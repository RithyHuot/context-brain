'use client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './code-block';

interface MarkdownContentProps {
  content: string;
  /** Slightly muted styling for streaming in-progress content */
  dim?: boolean;
}

export function MarkdownContent({ content, dim }: MarkdownContentProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        // Code blocks → existing Prism CodeBlock; inline code → styled span
        code({ className, children, ...props }) {
          const isInline = !className && !String(children).includes('\n');
          if (isInline) {
            return (
              <code
                className="rounded bg-surface-tertiary px-1 py-0.5 font-mono text-xs text-text-primary"
                {...props}
              >
                {children}
              </code>
            );
          }
          const language = className?.replace('language-', '') ?? 'text';
          return <CodeBlock code={String(children).replace(/\n$/, '')} language={language} />;
        },
        pre({ children }) {
          // react-markdown wraps code blocks in <pre>; we handle styling inside CodeBlock
          return <>{children}</>;
        },
        p({ children }) {
          return <p className="mb-3 last:mb-0 leading-relaxed">{children}</p>;
        },
        h1({ children }) {
          return <h1 className="mb-3 mt-5 text-lg font-bold text-text-primary first:mt-0">{children}</h1>;
        },
        h2({ children }) {
          return <h2 className="mb-2 mt-4 text-base font-semibold text-text-primary first:mt-0">{children}</h2>;
        },
        h3({ children }) {
          return <h3 className="mb-2 mt-3 text-sm font-semibold text-text-primary first:mt-0">{children}</h3>;
        },
        ul({ children }) {
          return <ul className="mb-3 ml-4 list-disc space-y-1">{children}</ul>;
        },
        ol({ children }) {
          return <ol className="mb-3 ml-4 list-decimal space-y-1">{children}</ol>;
        },
        li({ children }) {
          return <li className="leading-relaxed">{children}</li>;
        },
        blockquote({ children }) {
          return (
            <blockquote className="mb-3 border-l-2 border-brain-500 pl-4 text-text-secondary italic">
              {children}
            </blockquote>
          );
        },
        a({ href, children }) {
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brain-400 underline underline-offset-2 hover:text-brain-300"
            >
              {children}
            </a>
          );
        },
        strong({ children }) {
          return <strong className="font-semibold text-text-primary">{children}</strong>;
        },
        hr() {
          return <hr className="my-4 border-border" />;
        },
        table({ children }) {
          return (
            <div className="mb-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-border text-sm">{children}</table>
            </div>
          );
        },
        thead({ children }) {
          return <thead className="bg-surface-secondary">{children}</thead>;
        },
        th({ children }) {
          return <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-text-muted">{children}</th>;
        },
        td({ children }) {
          return <td className="px-3 py-2 text-text-secondary">{children}</td>;
        },
        tr({ children }) {
          return <tr className="border-b border-border last:border-0">{children}</tr>;
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
