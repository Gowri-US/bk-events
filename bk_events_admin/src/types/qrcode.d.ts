// Minimal typings for the browser build of `qrcode` (no @types package installed).
declare module "qrcode" {
  export function toDataURL(text: string, options?: { margin?: number; width?: number; errorCorrectionLevel?: "L" | "M" | "Q" | "H" }): Promise<string>;
}
