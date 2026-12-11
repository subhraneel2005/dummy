// Screenshots are shrunk before they go to a model: width at most 1366 (two 768 px tiles across, one down for 16:9),
// JPEG. That is about a third of the image tokens of a full-HD capture and far fewer bytes. Clicks are planned on a
// 0-1000 scale, so the position of a click does not depend on the size sent.
import { nativeImage } from "electron";

export const SHOT_WIDTH = 1366;

export function shrinkImage(png: Buffer, maxWidth = SHOT_WIDTH): { mime: string; data: string } {
  const img = nativeImage.createFromBuffer(png);
  if (img.isEmpty()) return { mime: "image/png", data: png.toString("base64") };
  const small = img.getSize().width > maxWidth ? img.resize({ width: maxWidth, quality: "good" }) : img;
  const jpg = small.toJPEG(80);
  return jpg.length < png.length ? { mime: "image/jpeg", data: jpg.toString("base64") } : { mime: "image/png", data: png.toString("base64") };
}
