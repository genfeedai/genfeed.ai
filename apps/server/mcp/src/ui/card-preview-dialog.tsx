import { ButtonVariant } from '@genfeedai/contracts';
import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  CardPromptDetails,
  ImagePreview,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Text } from '@ui/typography/text';
import Image from 'next/image';
import type { RefObject } from 'react';

const MEDIA_DESCRIPTION_DIALOG_THRESHOLD = 120;

export function mediaPromptDetails(
  item: McpCard,
): CardPromptDetails | undefined {
  const facts = item.promptFacts?.length ? item.promptFacts : undefined;
  const promptText = item.description || undefined;
  return facts || promptText ? { facts, text: promptText } : undefined;
}

export function hasPromptDialogTrigger(item: McpCard): boolean {
  return Boolean(
    item.promptFacts?.length ||
      item.description.length > MEDIA_DESCRIPTION_DIALOG_THRESHOLD,
  );
}

interface CardPreviewDialogProps {
  preview: ImagePreview | null;
  closeButton: RefObject<HTMLButtonElement | null>;
  returnFocus: RefObject<HTMLElement | null>;
  onClose(): void;
}

export function CardPreviewDialog({
  preview,
  closeButton,
  returnFocus,
  onClose,
}: CardPreviewDialogProps) {
  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        className={
          preview?.src
            ? 'lightbox max-w-4xl'
            : preview?.content
              ? 'reader max-w-3xl'
              : 'prompt-dialog max-w-2xl'
        }
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          closeButton.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
        }}
      >
        <DialogTitle>{preview?.title || 'Generated image'}</DialogTitle>
        <DialogBody className="flex flex-col gap-4">
          {preview?.content ? (
            <Text
              as="p"
              size="sm"
              className="whitespace-pre-wrap break-words leading-relaxed"
            >
              {preview.content}
            </Text>
          ) : (
            <>
              {preview?.src ? (
                <Image
                  src={preview.src}
                  alt={preview.title}
                  width={0}
                  height={0}
                  className="mx-auto h-auto max-h-[75vh] w-auto max-w-full object-contain"
                />
              ) : null}
              {preview?.prompt?.facts?.length ? (
                <DefinitionList variant="compact" className="prompt-details">
                  {preview.prompt.facts.map((fact) => (
                    <div key={fact.label} className="flex flex-col gap-0.5">
                      <DefinitionTerm className="text-foreground/70">
                        {fact.label}
                      </DefinitionTerm>
                      <DefinitionDetail className="min-w-0 whitespace-pre-line break-words text-sm text-foreground">
                        {fact.value}
                      </DefinitionDetail>
                    </div>
                  ))}
                </DefinitionList>
              ) : null}
              {preview?.prompt?.text ? (
                <Text
                  as="p"
                  size="sm"
                  className="whitespace-pre-wrap break-words leading-relaxed"
                >
                  {preview.prompt.text}
                </Text>
              ) : null}
            </>
          )}
        </DialogBody>
        <DialogClose asChild>
          <Button
            ref={closeButton}
            withWrapper={false}
            variant={ButtonVariant.SECONDARY}
            className="close"
          >
            Close
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
