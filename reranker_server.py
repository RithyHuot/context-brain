"""
Reranker sidecar — Python FastAPI service.

Deploys nvidia/llama-nemotron-rerank-1b-v2 for cross-encoder reranking.
Exposes POST /rerank and GET /health.

The model is loaded at container startup via the FastAPI lifespan hook.
For gated HuggingFace models (e.g. Nemotron) set HUGGING_FACE_HUB_TOKEN
in the environment before starting the container.

- Batched processing (default 16, max_length 512)
- Port 18080
- Scores via torch.sigmoid(outputs.logits)
- Runs on CUDA if available, else CPU
"""
import logging
import os
import warnings
from contextlib import asynccontextmanager
from typing import Annotated

import torch
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from transformers import AutoModelForSequenceClassification, AutoTokenizer

# Suppress noisy HF/transformers warnings before any model load
os.environ.setdefault("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1")
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
warnings.filterwarnings("ignore", message=".*unauthenticated requests.*")
warnings.filterwarnings("ignore", category=FutureWarning, module="transformers_modules")

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

for name in ("httpx", "huggingface_hub", "huggingface_hub.utils._http", "transformers"):
    logging.getLogger(name).setLevel(logging.ERROR)

MODEL_NAME = os.getenv("MODEL_NAME", "nvidia/llama-nemotron-rerank-1b-v2")
BATCH_SIZE = int(os.getenv("BATCH_SIZE", "16"))
MAX_LENGTH = int(os.getenv("MAX_LENGTH", "512"))
MAX_TEXTS = int(os.getenv("MAX_TEXTS", "512"))

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

tokenizer = None
model = None


_MAX_LOAD_RETRIES = 5
_RETRY_DELAY_S = 10


@asynccontextmanager
async def lifespan(app: FastAPI):
    global tokenizer, model
    last_exc: Exception | None = None
    for attempt in range(1, _MAX_LOAD_RETRIES + 1):
        try:
            logger.info(f"Loading model {MODEL_NAME} on {device} (attempt {attempt}/{_MAX_LOAD_RETRIES})...")
            tokenizer = AutoTokenizer.from_pretrained(MODEL_NAME, trust_remote_code=True)
            model = AutoModelForSequenceClassification.from_pretrained(
                MODEL_NAME, trust_remote_code=True,
                torch_dtype=torch.bfloat16,
            )
            model.to(device)
            model.eval()
            logger.info("Model loaded successfully.")
            break
        except Exception as e:
            last_exc = e
            logger.warning(f"Model load attempt {attempt} failed: {e}")
            if attempt < _MAX_LOAD_RETRIES:
                import asyncio
                await asyncio.sleep(_RETRY_DELAY_S)
    else:
        logger.error(f"FATAL: Failed to load model {MODEL_NAME} after {_MAX_LOAD_RETRIES} attempts: {last_exc}")
        raise RuntimeError(f"Could not load {MODEL_NAME}") from last_exc
    yield


app = FastAPI(lifespan=lifespan)


class RerankRequest(BaseModel):
    query: Annotated[str, Field(max_length=10_000)]
    texts: Annotated[
        list[Annotated[str, Field(max_length=100_000)]],
        Field(max_length=MAX_TEXTS),
    ]


class RerankResponse(BaseModel):
    scores: list[float]


@app.post("/rerank", response_model=RerankResponse)
def rerank(req: RerankRequest):
    if not model or not tokenizer:
        raise HTTPException(status_code=503, detail="Model not loaded yet")
    if len(req.texts) > MAX_TEXTS:
        raise HTTPException(
            status_code=422,
            detail=f"texts exceeds maximum allowed count of {MAX_TEXTS}",
        )
    scores = []
    for i in range(0, len(req.texts), BATCH_SIZE):
        batch = req.texts[i : i + BATCH_SIZE]
        pairs = [[req.query, t] for t in batch]
        inputs = tokenizer(
            pairs,
            padding=True,
            truncation=True,
            max_length=MAX_LENGTH,
            return_tensors="pt",
        )
        inputs = {k: v.to(device) for k, v in inputs.items()}
        with torch.no_grad():
            logits = model(**inputs).logits
        # logits shape: (batch, 1) — flatten to 1-D before converting to list
        batch_scores = torch.sigmoid(logits).squeeze(dim=-1)
        if batch_scores.dim() == 0:
            # Single-item batch: squeeze(-1) collapses to scalar tensor
            batch_scores = batch_scores.unsqueeze(0)
        scores.extend(batch_scores.tolist())
    return RerankResponse(scores=scores)


@app.get("/health")
def health():
    if model and tokenizer:
        return {"status": "ok"}
    raise HTTPException(status_code=503, detail="Model loading")
