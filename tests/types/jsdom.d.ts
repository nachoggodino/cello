declare module "jsdom" {
  export class JSDOM {
    constructor(html: string, options?: { runScripts?: "dangerously" | "outside-only" });
    readonly window: Pick<Window, "document" | "close"> & { Event: typeof Event; MouseEvent: typeof MouseEvent };
  }
}
