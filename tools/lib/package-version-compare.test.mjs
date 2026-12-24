#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import {
  compareSemver,
  isStrictSemverGreater,
  parseSemverTriple,
} from "./package-version-compare.mjs";

test("parseSemverTriple accepts leading X.Y.Z", () => {
  assert.deepEqual(parseSemverTriple("1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseSemverTriple("  0.1.31  "), [0, 1, 31]);
  assert.deepEqual(parseSemverTriple("1.2.3-beta.1"), [1, 2, 3]);
});

test("parseSemverTriple rejects invalid", () => {
  assert.equal(parseSemverTriple(""), null);
  assert.equal(parseSemverTriple("v1.2.3"), null);
});

test("compareSemver orders versions", () => {
  assert.equal(compareSemver("0.1.31", "0.1.30"), 1);
  assert.equal(compareSemver("0.1.30", "0.1.31"), -1);
  assert.equal(compareSemver("1.0.0", "1.0.0"), 0);
  assert.equal(compareSemver("2.0.0", "1.9.99"), 1);
});

test("isStrictSemverGreater", () => {
  assert.equal(isStrictSemverGreater("0.1.31", "0.1.30"), true);
  assert.equal(isStrictSemverGreater("0.1.30", "0.1.30"), false);
  assert.equal(isStrictSemverGreater("0.1.29", "0.1.30"), false);
});