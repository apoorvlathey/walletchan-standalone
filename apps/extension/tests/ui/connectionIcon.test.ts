import assert from "node:assert/strict";
import test from "node:test";
import { localConnectionIcon } from "../../src/components/DappConnection/connectionIcon";

test("connection icons reject third-party, site-supplied remote, SVG, and executable sources", () => {
  for (const source of [
    "https://www.google.com/s2/favicons?domain=example.com",
    "https://example.com/favicon.png",
    "//example.com/icon.png",
    "javascript:alert(1)",
    "data:image/svg+xml;base64,PHN2Zz4=",
  ]) {
    assert.equal(localConnectionIcon(source), undefined);
  }
  assert.equal(
    localConnectionIcon(
      "https://example.com/favicon.png",
      "/icons/icon128.png",
    ),
    "/icons/icon128.png",
  );
  const pixel = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  assert.equal(localConnectionIcon(pixel), pixel);
});
