import { useCallback, useRef, useState } from "react";
import { createEditorDocument, executeEditorCommand } from "../../../editor-core/src/internal.js";
import type { CreateEditorWorkbookOptions, EditorCommandResult, EditorDocument, EditorDocumentCommand } from "../../../editor-core/src/internal.js";
import { validateTableViewCommand } from "../table-view-commands.js";
import { useSourceHistory } from "./useSourceHistory.js";

export interface VisualHistoryController {
  undo: () => void;
  redo: () => void;
}

interface VisualCommandControllerOptions {
  initialDocument: EditorDocument;
  workbookOptions: CreateEditorWorkbookOptions;
  executeCommand?: (command: EditorDocumentCommand) => EditorCommandResult;
  historyController?: VisualHistoryController;
  onCommandFailure?: (failure: Extract<EditorCommandResult, { ok: false }>) => void;
  onDocumentApplied: () => void;
  onSourceChange: (source: string) => void;
}

export function useVisualCommandController(options: VisualCommandControllerOptions) {
  const [editorDocument, setEditorDocument] = useState(options.initialDocument);
  const editorDocumentRef = useRef(editorDocument);
  const [liveMessage, setLiveMessage] = useState("");
  const [commandError, setCommandError] = useState<string | null>(null);

  const replaceDocument = useCallback((document: EditorDocument) => {
    editorDocumentRef.current = document;
    setEditorDocument(document);
  }, []);

  const applySourceSnapshot = useCallback(
    (nextSource: string) => {
      replaceDocument(createEditorDocument(nextSource, options.workbookOptions));
      options.onDocumentApplied();
      setCommandError(null);
      options.onSourceChange(nextSource);
    },
    [options, replaceDocument]
  );

  const localHistory = useSourceHistory(editorDocument.source, applySourceSnapshot, setLiveMessage);
  const undo = options.historyController?.undo ?? localHistory.undo;
  const redo = options.historyController?.redo ?? localHistory.redo;

  const runCommand = useCommandRunner(editorDocumentRef, options, localHistory.pushHistoryEntry, replaceDocument, setCommandError);

  const commandsForView = (activeSheetIndex: number, viewEnabled: boolean) => createViewCommands(runCommand, viewEnabled ? activeSheetIndex : undefined);

  return {
    commandError,
    commandsForView,
    editorDocument,
    liveMessage,
    redo,
    replaceDocument,
    setCommandError,
    setLiveMessage,
    undo
  };
}

function createViewCommands(run: (command: EditorDocumentCommand, lockedSheetIndex?: number) => EditorCommandResult, lockedSheetIndex?: number) {
  return {
    commit: (command: EditorDocumentCommand): boolean => run(command, lockedSheetIndex).ok,
    runCommand: (command: EditorDocumentCommand): EditorCommandResult => run(command, lockedSheetIndex)
  };
}

function useCommandRunner(
  documentRef: { current: EditorDocument },
  options: VisualCommandControllerOptions,
  pushHistoryEntry: (source: string) => void,
  replaceDocument: (document: EditorDocument) => void,
  setCommandError: (message: string | null) => void
) {
  return useCallback(
    (command: EditorDocumentCommand, lockedSheetIndex?: number): EditorCommandResult => {
      const currentDocument = documentRef.current;
      const blocked = validateTableViewCommand(currentDocument.workbook, command, lockedSheetIndex);
      const result = blocked
        ? ({ ok: false, reason: "invalid-command", message: blocked, document: currentDocument } as const)
        : options.executeCommand
          ? options.executeCommand(command)
          : executeEditorCommand(currentDocument, command, options.workbookOptions);
      if (!result.ok) {
        setCommandError(result.message);
        options.onCommandFailure?.(result);
        return result;
      }
      setCommandError(null);
      if (!options.historyController && result.source !== currentDocument.source) {
        pushHistoryEntry(currentDocument.source);
      }
      replaceDocument(result.document);
      options.onSourceChange(result.source);
      return result;
    },
    [documentRef, options, pushHistoryEntry, replaceDocument, setCommandError]
  );
}
