import { useCallback, useState } from "react";
import type { EditorCommandResult, EditorDocument, EditorDocumentCommand } from "../../../editor-core/src/internal.js";

export interface VisualHistoryController {
  undo: () => void;
  redo: () => void;
}

interface VisualCommandControllerOptions {
  initialDocument: EditorDocument;
  executeCommand: (command: EditorDocumentCommand) => EditorCommandResult;
  historyController: VisualHistoryController;
  onCommandFailure?: (failure: Extract<EditorCommandResult, { ok: false }>) => void;
  onDocumentApplied: () => void;
}

export function useVisualCommandController(options: VisualCommandControllerOptions) {
  const [editorDocument, replaceDocument] = useState(options.initialDocument);
  const [liveMessage, setLiveMessage] = useState("");
  const [commandError, setCommandError] = useState<string | null>(null);
  const runCommand = useCallback(
    (command: EditorDocumentCommand): EditorCommandResult => {
      const result = options.executeCommand(command);
      if (!result.ok) {
        setCommandError(result.message);
        options.onCommandFailure?.(result);
        return result;
      }
      setCommandError(null);
      replaceDocument(result.document);
      return result;
    },
    [options]
  );

  const commandsForView = () => ({
    commit: (command: EditorDocumentCommand) => runCommand(command).ok,
    runCommand
  });

  return {
    commandError,
    commandsForView,
    editorDocument,
    liveMessage,
    redo: options.historyController.redo,
    replaceDocument,
    setCommandError,
    setLiveMessage,
    undo: options.historyController.undo
  };
}
