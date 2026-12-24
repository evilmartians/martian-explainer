import { test } from "node:test";
import assert from "node:assert/strict";
import { urlOf } from "./serverInfo.ts";

test("a server is reached at the address it listens on, and one that listens on all of them at localhost", () => {
  for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"]) assert.equal(urlOf(host, 8000), "http://localhost:8000/");
  assert.equal(urlOf("192.168.1.5", 8000), "http://192.168.1.5:8000/");
  assert.equal(urlOf("fd00::5", 8000), "http://[fd00::5]:8000/");
});
