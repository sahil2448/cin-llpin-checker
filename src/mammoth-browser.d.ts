declare module "mammoth/mammoth.browser.js" {
  interface RawTextResult {
    value: string;
  }

  interface MammothBrowser {
    extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<RawTextResult>;
  }

  const mammoth: MammothBrowser;
  export default mammoth;
}
