"use strict";

function rol8(v, n) {
  v &= 255;
  n &= 7;
  return ((v << n) | (v >>> ((8 - n) & 7))) & 255;
}
function ror8(v, n) {
  return rol8(v, -n);
}
function xorBytes(data, key) {
  const mask = typeof key === "number" ? [key] : key;
  if (!mask.length) throw new RangeError("Expected a non-empty mask");
  return Buffer.from(data).map((v, i) => v ^ mask[i % mask.length]);
}
module.exports = { rol8, ror8, xorBytes };
