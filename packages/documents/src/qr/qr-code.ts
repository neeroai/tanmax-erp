// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { RawOptions } from "@bwip-js/node";
import bwipjs from "@bwip-js/node";

export async function generateQRCode(
  text: string,
  size: number,
  color?: string
): Promise<string> {
  const buffer = await bwipjs.toBuffer({
    bcid: "qrcode",
    text,
    scale: 2,
    height: size,
    width: size,
    ...(color && { barcolor: color })
  });
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

// A module's dot radius (a module is 1 x 1). At 0.45 a phone camera reads the
// code at its on-screen size as reliably as a plain one; at 0.4 it misses more.
const DOT_RADIUS = 0.45;
/** A QR code as an SVG drawn in dots: a dark module is a dark dot in the
 *  code's color, a light module is left white. No brand mark is drawn under
 *  it: the product carries no fixed brand. */
export function generateQRCodeSVG(text: string, color = "000000"): string {
  // `eclevel` is a BWIPP qrcode option bwip-js passes through but does not type.
  const options: RawOptions & { eclevel: "L" | "M" | "Q" | "H" } = {
    bcid: "qrcode",
    text,
    eclevel: "H"
  };
  const [symbol] = bwipjs.raw(options);
  if (!symbol || !("pixs" in symbol)) {
    throw new Error("Could not encode the QR code");
  }
  // One unit per module; a QR code is square.
  const { pixs, pixx: size } = symbol;

  // The three 7 x 7 finder patterns stay solid squares: scanners find the
  // code by them.
  const finders: [number, number][] = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7]
  ];
  const isFinder = (x: number, y: number) =>
    finders.some(([fx, fy]) => x >= fx && x < fx + 7 && y >= fy && y < fy + 7);
  const finderSquares = finders
    .map(
      ([x, y]) =>
        `M${x} ${y}h7v7h-7z` +
        `M${x + 1} ${y + 1}v5h5v-5z` +
        `M${x + 2} ${y + 2}h3v3h-3z`
    )
    .join("");

  const dot = (x: number, y: number) =>
    `M${x + 0.5 - DOT_RADIUS} ${y + 0.5}` +
    `a${DOT_RADIUS} ${DOT_RADIUS} 0 1 0 ${DOT_RADIUS * 2} 0` +
    `a${DOT_RADIUS} ${DOT_RADIUS} 0 1 0 ${-DOT_RADIUS * 2} 0z`;

  let darkDots = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isFinder(x, y)) continue;
      if (pixs[y * size + x] === 1) darkDots += dot(x, y);
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" fill="#ffffff" />` +
    `<path d="${darkDots}" fill="#${color}" />` +
    `<path d="${finderSquares}" fill="#${color}" fill-rule="evenodd" />` +
    "</svg>"
  );
}

export function generateQRCodeSync(text: string, size: number): string {
  // bwipjs.toBuffer returns a Promise, but when called without await
  // in a synchronous context, we need to handle it differently
  // For now, keeping the existing async implementation
  throw new Error(
    "Synchronous QR code generation not supported. Use async version or inline implementation."
  );
}
