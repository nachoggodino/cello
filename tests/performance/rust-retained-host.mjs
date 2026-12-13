export async function makeRetainedHost(bytes) {
  const start = performance.now();
  const { instance } = await WebAssembly.instantiate(bytes);
  const initializationMs = performance.now() - start;
  const e = instance.exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  function input(value, fn) {
    const bytes = encoder.encode(value);
    const ptr = e.allocate(bytes.length);
    try {
      new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
      return fn(ptr, bytes.length);
    } finally { e.release(ptr, bytes.length); }
  }
  function output(packed) {
    if (packed === 0n) throw new Error("invalid document operation");
    const ptr = Number(packed & 0xffffffffn);
    const len = Number(packed >> 32n & 0xffffffffn);
    try {
      return decoder.decode(new Uint8Array(e.memory.buffer, ptr, len));
    } finally { e.release(ptr, len); }
  }
  const collator = new Intl.Collator("en", {numeric:true,sensitivity:"base"});
  function open(source) {
    const id = input(source, e.open_document);
    if (!id) throw new Error("unsupported source");
    let closed = false;
    function live() { if (closed) throw new Error("closed document"); }
    let cachedSort = "";
    function projectCollated(sheet,rules) {
      live();
      const col=rules.findIndex(r=>r.sort);
      if(col<0)return JSON.parse(output(input(JSON.stringify(rules),(ptr,len)=>e.document_project(id,sheet,ptr,len))));
      const rev=Number(e.document_revision(id));
      const key=rev+":"+sheet+":"+col;
      let ranks=null;
      if(cachedSort!==key){
        const keys=JSON.parse(output(e.document_sort_keys(id,sheet,col)));
        keys.sort(collator.compare);
        ranks=Object.create(null);
        let rank=0;
        for(let i=0;i<keys.length;i++){
          if(i&&collator.compare(keys[i-1],keys[i])!==0)rank++;
          ranks[keys[i]]=rank;
        }
      }
      const result=JSON.parse(output(input(JSON.stringify({rules,ranks}),(ptr,len)=>e.document_project_collated(id,sheet,rev,ptr,len))));
      cachedSort=key;
      return result;
    }
    return {
      projectCollated,
      projectSavedCollated(sheet,view){live();return projectCollated(sheet,JSON.parse(output(e.document_saved_rules(id,sheet,view))));},
      projectEvaluated(sheet,rules){live();return JSON.parse(output(input(JSON.stringify(rules),(ptr,len)=>e.document_project_evaluated(id,sheet,ptr,len))));},
      setComputed(expected,values){live();return Boolean(input(JSON.stringify(values),(ptr,len)=>e.document_set_computed(id,expected,ptr,len)));},
      renameSheet(expected,sheet,name){live();return Boolean(input(name,(ptr,len)=>e.document_rename_sheet(id,expected,sheet,ptr,len)));},
      insertColumn(expected,sheet,after,layout="compact"){live();return Boolean(e.document_insert_column(id,expected,sheet,after??0xffffffff,layout==="pretty"?1:0));},
      editToken(expected,sheet,row,col,value,layout="compact"){live();return Boolean(input(value,(ptr,len)=>e.document_edit_token(id,expected,sheet,row,col,ptr,len,layout==="pretty"?1:0)));},
      appendSheet(expected,layout="compact"){live();return Boolean(e.document_append_sheet(id,expected,layout==="pretty"?1:0));},
      removeSheet(expected,sheet,layout="compact"){live();return Boolean(e.document_remove_sheet(id,expected,sheet,layout==="pretty"?1:0));},
      renderBody(evaluated=false){live();return output(e.document_render_body(id,evaluated?1:0));},
      historyBytes() { live(); return Number(e.document_history_bytes(id)); },
      get revision() { live(); return Number(e.document_revision(id)); },
      source() { live(); return output(e.document_source(id)); },
      window(sheet, start, count) { live(); return JSON.parse(output(e.document_window(id, sheet, start, count))); },
      project(sheet, rules) { live(); return JSON.parse(output(input(JSON.stringify(rules), (ptr,len)=>e.document_project(id,sheet,ptr,len)))); },
      projectSaved(sheet,view) { live(); return JSON.parse(output(e.document_project_saved(id,sheet,view))); },
      edit(expected, sheet, row, col, value, layout = "compact") {
        live();
        if (!Number.isInteger(expected) || expected < 0 || expected > 0xffffffff) throw new Error("invalid revision");
        return Boolean(input(value, (ptr, len) => e.document_edit_scalar(id, expected, sheet, row, col, ptr, len, layout === "pretty" ? 1 : 0)));
      },
      batch(expected, edits, layout = "compact", token = false) {
        live();
        if (!Number.isInteger(expected) || expected < 0 || expected > 0xffffffff || edits.length > 10000) throw new Error("invalid batch");
        const encoded = edits.map(({sheet,row,col,replacement}) => {
          if (![sheet,row,col].every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff) || typeof replacement !== "string" || /[\r\n]/.test(replacement)) throw new Error("invalid batch address or value");
          return [sheet,row,col,replacement].join("\t");
        }).join("\n");
        return Boolean(input(encoded, (ptr,len) => (token?e.document_edit_token_batch:e.document_edit_batch)(id,expected,ptr,len,layout === "pretty" ? 1 : 0)));
      },
      insertRow(expected,sheet,after,layout="compact") {
        live();
        if(![expected,sheet].every(n=>Number.isInteger(n)&&n>=0&&n<0xffffffff)|| (after!==undefined&&(!Number.isInteger(after)||after<0||after>=0xffffffff))) throw new Error("invalid row address");
        return Boolean(e.document_insert_row(id,expected,sheet,after??0xffffffff,layout==="pretty"?1:0));
      },
      undo(expected) { live(); return Boolean(e.document_undo(id,expected)); },
      redo(expected) { live(); return Boolean(e.document_redo(id,expected)); },
      close() { if (!closed) { e.close_document(id); closed = true; } }
    };
  }

  function openIncremental(source){
    const id=input(source,e.incremental_open);
    if(!id)throw new Error("unsupported row-block document");
    let closed=false;
    const live=()=>{if(closed)throw new Error("closed row-block document");};
    return {
      get revision(){live();return Number(e.incremental_revision(id));},
      get parsedBlocks(){live();return Number(e.incremental_parsed_blocks(id));},
      replace(expected,source){live();return Boolean(input(source,(ptr,len)=>e.incremental_replace(id,expected,ptr,len)));},
      window(sheet,start,count){live();return JSON.parse(output(e.incremental_window(id,sheet,start,count)));},
      close(){if(!closed){e.incremental_close(id);closed=true;}}
    };
  }
  return { openIncremental, open, initializationMs, memoryBytes: () => e.memory.buffer.byteLength };
}
