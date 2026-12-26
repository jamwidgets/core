import { describe, expect, it } from "vitest";

import { formValues } from "../src/index.js";

describe("formValues", () => {
  it("keeps every ticked box of a group, and single fields as text", () => {
    const form = new FormData();
    form.append("email", "ada@example.com");
    for (const interest of ["knitting", "bread", "maps"]) form.append("interests", interest);
    form.append("note", "");
    expect(formValues(form)).toEqual({
      email: "ada@example.com",
      interests: ["knitting", "bread", "maps"],
      note: "",
    });
  });

  it("sends a file as its name, not as {}", () => {
    const form = new FormData();
    form.append("cv", new File(["x"], "cv.pdf"));
    expect(JSON.stringify(formValues(form))).toBe('{"cv":"cv.pdf"}');
  });
});
