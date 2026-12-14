// Reference-only session factory retained for differential tests.
import { createEditorDocument } from "./document.js";
import { executeWithViewLocks } from "./execute-command.js";
import { formatEditorDocument } from "./layout.js";
import { EditorSessionStore } from "./session-store.js";
import type { CreateEditorSessionOptions, EditorSession } from "./session-model.js";

export function createEditorSession(options:CreateEditorSessionOptions):EditorSession{
  const backend=options.experimentalBackend;
  return new EditorSessionStore(options,{
    document:(source,opts,retainInputs)=>createEditorDocument(source,opts,backend?.tryParse,backend?.tryDescribe,undefined,retainInputs),
    execute:(document,command,opts,locked)=>executeWithViewLocks(document,command,opts,locked,backend),
    format:(document,layout,opts,formatter)=>{
      const verified=document.summary&&backend?.tryFormat;
      return formatEditorDocument(document,layout,opts,verified||formatter,backend?.tryParse,verified?backend?.tryDescribe:undefined);
    }
  });
}
