import { createNativeDocument } from "./document-projection.js";
import { executeNativeCommand } from "./native-command.js";
import { EditorSessionStore } from "./session-store.js";
import type { CreateEditorSessionOptions, EditorSession } from "./session-model.js";
import type { RustCommandBackend } from "./rust-backend.js";

export function createNativeSession(options:Omit<CreateEditorSessionOptions,"experimentalBackend">,backend:RustCommandBackend & {onAccepted?():void}):EditorSession{
  return new EditorSessionStore({...options,experimentalBackend:backend},{
    document:(source,opts,retainInputs)=>createNativeDocument(source,opts,backend.tryDescribe,undefined,retainInputs),
    execute:(document,command,opts,locked)=>executeNativeCommand(document,command,opts,locked,backend),
    format:(document,layout,opts)=>{
      const source=backend.tryFormat(document.source,layout);
      if(source===undefined)return {ok:false,reason:"postcondition-failed",message:"Formatting changed workbook semantics, so the source change was discarded.",document};
      return {ok:true,source,document:source===document.source?document:createNativeDocument(source,opts,backend.tryDescribe,undefined,true)};
    }
  });
}
