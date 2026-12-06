"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  AgentIcon,
  AttachIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  ErrorIcon,
  ReasoningIcon,
  RefreshIcon,
  SparkleIcon,
  TrashIcon,
  UserIcon,
} from "@/components/aqvenor/icons";
import type { Message } from "@/lib/aqvenor/types";
import { useAqvenor } from "@/lib/aqvenor/store";
import { useT } from "@/lib/aqvenor/useT";
import { fmtInt, fmtTimeShort } from "@/lib/aqvenor/format";
import { useModel } from "@/lib/aqvenor/useModel";
import { regenerate } from "@/lib/aqvenor/scenario";
import { delegatedOwnerOf, refuseDelegatedSend } from "@/lib/aqvenor/delegation";
import { conversations } from "@/lib/aqvenor/backend";
import { isServerId } from "@/lib/aqvenor/sync";
import { Markdown } from "./Markdown";
import { ToolCallItem } from "./ToolCallItem";
import { MessageBlocks } from "./blocks";

/** Localized provider-error headline (InvalidApiKey → error.kind.invalidApiKey),
    or null for an unknown kind — then only the raw server text shows. */
function errorKindLabel(t: (key: string) => string, kind: string): string | null {
  const key = `error.kind.${kind.charAt(0).toLowerCase()}${kind.slice(1)}`;
  const label = t(key);
  return label === key ? null : label;
}

function UserMessage({ message, sessionId }: { message: Message; sessionId?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const currentSessionId = useAqvenor((s) => s.currentSessionId);
  const resolvedId = sessionId ?? currentSessionId;
  const runnerBusy = useAqvenor((s) => {
    const st = s.sessionRunnerOf(resolvedId).status;
    return st === "running" || st === "awaiting-approval";
  });

  return (
    <div className="flex animate-msg-in justify-end py-2">
      <div className="flex max-w-[min(620px,92%)] flex-col items-end gap-1">
        {message.attachments && message.attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5">
            {message.attachments.map((a) => (
              <span
                key={a.id}
                className="flex items-center gap-1.5 rounded-sm border border-line-faint bg-surface-1 px-2 py-1 text-[11px] text-fg-2"
              >
                <AttachIcon size={10} className="text-fg-3" />
                {a.name}
                <span className="font-mono text-[9.5px] text-fg-3">{fmtInt(a.sizeKb, t.locale)} KB</span>
              </span>
            ))}
          </div>
        )}
        <div className="group relative overflow-hidden rounded-lg rounded-br-sm border border-line-faint bg-surface-2 px-3.5 py-2.5 transition-colors duration-150 hover:border-line hover:bg-surface-hover/50">
          <span
            className="absolute inset-y-0 left-0 w-[2px] origin-top scale-y-0 rounded-full bg-accent transition-transform duration-200 group-hover:scale-y-100"
            aria-hidden
          />
          <p className="whitespace-pre-wrap text-[13px] leading-[1.6] text-fg-1">
            {message.content}
          </p>
          <div className="absolute -left-[74px] top-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover:opacity-100">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(message.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
              className="flex h-6 w-6 items-center justify-center rounded-xs text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg-1"
              aria-label={t("common.copy")}
              title={t("common.copy")}
            >
              {copied ? <CheckIcon size={11} className="text-success" /> : <CopyIcon size={11} />}
            </button>
            <button
              type="button"
              disabled={runnerBusy}
              onClick={() => useAqvenor.getState().setDraft(message.content, resolvedId)}
              className="flex h-6 w-6 items-center justify-center rounded-xs text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg-1 disabled:opacity-40"
              aria-label={t("common.edit")}
              title={t("common.edit")}
            >
              <EditIcon size={11} />
            </button>
          </div>
        </div>
        <span className="flex items-center gap-1 pr-1 text-[10px] text-fg-3">
          <UserIcon size={9} className="text-fg-3" aria-hidden />
          {fmtTimeShort(message.createdAt, t.locale)}
        </span>
      </div>
    </div>
  );
}

function ReasoningBlock({ text, streaming }: { text: string; streaming?: boolean }) {
  const t = useT();
  // Collapsed by default: the reasoning trace is context, not the answer. It stays
  // available for anyone who wants to see how the model got there.
  const [open, setOpen] = useState(false);

  return (
    <div className="animate-rise mb-2 overflow-hidden rounded-md border border-line-faint bg-surface-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-hover"
      >
        <ReasoningIcon size={12} className={`shrink-0 text-accent ${streaming ? "animate-pulse" : ""}`} aria-hidden />
        <span className="shrink-0 text-[11px] font-medium text-fg-2">{t("chat.reasoning")}</span>
        <span className="min-w-0 flex-1" />
        <ChevronDown
          size={12}
          className={`shrink-0 text-fg-3 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && (
        <div className="animate-fade border-t border-line-faint p-2">
          <div className="max-h-[280px] overflow-auto whitespace-pre-wrap rounded-sm bg-sunken p-2.5 text-[11.5px] leading-[1.6] text-fg-2">
            {text}
          </div>
        </div>
      )}
    </div>
  );
}

function AssistantMessage({ message, sessionId }: { message: Message; sessionId?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const currentSessionId = useAqvenor((s) => s.currentSessionId);
  const resolvedId = sessionId ?? currentSessionId;
  const delegatedBusy = useAqvenor((s) => !!delegatedOwnerOf(s, resolvedId));
  const runnerBusy = useAqvenor((s) => {
    const st = s.sessionRunnerOf(resolvedId).status;
    return st === "running" || st === "awaiting-approval";
  });
  const deleteMessage = useAqvenor((s) => s.deleteMessage);
  const model = useModel(message.modelId ?? "");
  const streaming = !!message.streaming && !message.cancelled && runnerBusy;

  return (
    <div className="group/msg animate-msg-in py-2">
      {/* header line */}
      <div className="mb-1.5 flex items-center gap-2">
        <span className="flex h-[18px] w-[18px] items-center justify-center rounded-xs bg-accent-soft text-accent">
          {streaming ? (
            <SparkleIcon size={10} className="animate-pulse-dot" />
          ) : (
            <AgentIcon size={10} />
          )}
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-2">
          {model?.name ?? t("message.assistant")}
        </span>
        {message.skills && message.skills.length > 0 && (
          <span
            className="animate-rise flex items-center gap-1 rounded-full border border-line-faint bg-sunken px-1.5 py-px font-mono text-[9px] tracking-[0.04em] text-fg-3"
            title={t("chat.skills.tooltip")}
          >
            <SparkleIcon size={9} className="shrink-0 text-warning" aria-hidden />
            {message.skills.join(" · ")}
          </span>
        )}
        {message.cancelled ? (
          <span className="text-[11px] text-fg-3">{t("tasks.status.stopped")}</span>
        ) : streaming && (
          <span className="text-[11px] text-fg-3">{t("chat.thinking")}</span>
        )}
        {message.usage && (
          <span className="ml-auto font-mono text-[10px] text-fg-3 opacity-0 transition-opacity group-hover/msg:opacity-100">
            {t(
              "message.usage",
              fmtInt(message.usage.inputTokens, t.locale),
              fmtInt(message.usage.outputTokens, t.locale),
              fmtInt(Math.round(message.usage.ms / 1000), t.locale),
            )}
          </span>
        )}
      </div>

      {/* reasoning / chain-of-thought — collapsed by default, streamed live from the provider */}
      {message.reasoning && message.reasoning.trim().length > 0 && (
        <ReasoningBlock text={message.reasoning} streaming={streaming} />
      )}

      {/* content */}
      {message.content ? (
        <div className={streaming ? "aq-caret" : undefined}>
          <Markdown text={message.content} />
        </div>
      ) : (
        streaming && (
          <div className="flex items-center gap-2 py-1">
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-accent" />
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-accent [animation-delay:200ms]" />
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-accent [animation-delay:400ms]" />
            </span>
            <span className="aq-shimmer h-1 w-24 rounded-full" aria-hidden />
          </div>
        )
      )}

      {/* run failure — surfaced inline so a failed send never reads as an empty reply */}
      {message.error && (
        <div className="mt-1.5 flex items-start gap-2 rounded-md border border-error/40 bg-error-soft px-3 py-2">
          <ErrorIcon size={13} className="mt-0.5 shrink-0 text-error" aria-hidden />
          <div className="min-w-0 flex-1">
            {message.errorKind && errorKindLabel(t, message.errorKind) && (
              <p className="text-[12px] font-semibold leading-[1.5] text-error">
                {errorKindLabel(t, message.errorKind)}
              </p>
            )}
            <p className="whitespace-pre-wrap text-[12px] leading-[1.5] text-error">{message.error}</p>
            <button
              type="button"
              onClick={() => regenerate(resolvedId)}
              disabled={runnerBusy || delegatedBusy}
              className="aq-focus-ring mt-1.5 flex h-6 items-center gap-1 rounded-xs border border-error/40 px-2 text-[11px] font-medium text-error transition-colors hover:bg-error-soft disabled:opacity-40"
              aria-label={t("chat.retry")}
              title={t("chat.retry")}
            >
              <RefreshIcon size={11} />
              {t("chat.retry")}
            </button>
          </div>
        </div>
      )}

      {/* blocks */}
      {message.blocks && message.blocks.length > 0 && (
        <MessageBlocks blocks={message.blocks} />
      )}

      {/* tool calls */}
      {message.toolCalls.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          {message.toolCalls.map((call) => (
            <ToolCallItem key={call.id} call={call} />
          ))}
        </div>
      )}

      {/* hover actions */}
      {!streaming && (
        <div className="mt-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover/msg:opacity-100">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(message.content);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-xs text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg-1"
            aria-label={t("common.copy")}
            title={t("common.copy")}
          >
            {copied ? <CheckIcon size={11} className="text-success" /> : <CopyIcon size={11} />}
          </button>
          <button
            type="button"
            onClick={() => regenerate(resolvedId)}
            disabled={runnerBusy || delegatedBusy}
            className="flex h-6 w-6 items-center justify-center rounded-xs text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg-1 disabled:opacity-40"
            aria-label={t("chat.regenerate")}
            title={t("chat.regenerate")}
          >
            <RefreshIcon size={11} />
          </button>
          <button
            type="button"
            onClick={() => {
              if (refuseDelegatedSend(useAqvenor.getState(), resolvedId)) return;
              // Optimistic local removal; also drop it on the server so a
              // session reload doesn't resurrect the message.
              if (isServerId(message.id)) {
                void conversations.deleteMessage(message.id).catch(() => undefined);
              }
              deleteMessage(message.id, resolvedId);
            }}
            disabled={delegatedBusy}
            className="flex h-6 w-6 items-center justify-center rounded-xs text-fg-3 transition-colors hover:bg-error-soft hover:text-error disabled:opacity-40"
            aria-label={t("common.delete")}
            title={t("common.delete")}
          >
            <TrashIcon size={11} />
          </button>
        </div>
      )}
    </div>
  );
}

export function MessageItem({ message, sessionId }: { message: Message; sessionId?: string }) {
  if (message.folded) return null;
  return message.role === "user" ? (
    <UserMessage message={message} sessionId={sessionId} />
  ) : (
    <AssistantMessage message={message} sessionId={sessionId} />
  );
}

export function FoldedNotice({ count }: { count: number }) {
  const t = useT();
  return (
    <div className="flex items-center gap-2 rounded-md border border-dashed border-line px-3 py-2 text-[11.5px] text-fg-3">
      <CloseIcon size={0} className="hidden" aria-hidden />
      <span>{t.p("chat.folded", count)}</span>
    </div>
  );
}
