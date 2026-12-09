import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeValue, mergeAll } from "./merge.js";

test("identical values pass through", () => {
  assert.deepEqual(mergeValue([1, 2], [1, 2], [1, 2]), [1, 2]);
});

test("a scalar changed on this device wins, an untouched one takes the account's", () => {
  assert.equal(mergeValue("a", "b", "a"), "b");
  assert.equal(mergeValue("a", "a", "b"), "b");
});

test("records merge by id: this device's edit wins, the account's new record is added", () => {
  const base = [{ id: "1", t: "old" }];
  const local = [{ id: "1", t: "mine" }];
  const remote = [{ id: "1", t: "old" }, { id: "2", t: "new" }];
  assert.deepEqual(mergeValue(base, local, remote), [{ id: "1", t: "mine" }, { id: "2", t: "new" }]);
});

test("a record deleted on the account does not come back", () => {
  const base = [{ id: "1" }, { id: "2" }];
  const local = [{ id: "1" }, { id: "2" }];
  const remote = [{ id: "1" }];
  assert.deepEqual(mergeValue(base, local, remote), [{ id: "1" }]);
});

test("objects merge key by key", () => {
  const out = mergeValue({ a: "1", b: "2" }, { a: "1", b: "9" }, { a: "7", b: "2" });
  assert.deepEqual(out, { a: "7", b: "9" });
});

test("mergeAll parses the stored JSON strings and writes them back", () => {
  const out = mergeAll(
    { notes: '{"1":"x"}' },
    { notes: '{"1":"x","2":"y"}' },
    { notes: '{"1":"x"}' },
    ["notes"]
  );
  assert.deepEqual(JSON.parse(out.notes), { 1: "x", 2: "y" });
});
