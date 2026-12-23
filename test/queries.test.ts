/** Every question to the route planner, against its published schema. */
import { parse, validate } from "graphql";
import { describe, expect, test } from "vitest";
import type { Query } from "../src/digitransit/client.js";
import * as queries from "../src/digitransit/queries.js";
import { SCHEMA } from "./emulator/digitransit.js";

const all = Object.entries(queries as Record<string, unknown>).filter((q): q is [string, Query<unknown>] => typeof (q[1] as Query<unknown>)?.text === "string");

describe("questions to the route planner", () => {
  test("there are some", () => expect(all.length).toBeGreaterThan(6));

  test.each(all)("%s fits the published schema, and only reads", (_, { text }) => {
    const document = parse(text);
    expect(validate(SCHEMA, document).map((e) => e.message)).toEqual([]);
    expect(document.definitions.map((d) => (d.kind === "OperationDefinition" ? d.operation : d.kind))).toEqual(["query"]);
  });

  test("a wrong one would be noticed", () => expect(validate(SCHEMA, parse(queries.HELLO.text.replace("start", "begin")))).toHaveLength(1));
});
