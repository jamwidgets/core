import { beforeAll, expect, it, vi } from "vitest";

// Enough of an element to keep attributes, without a DOM.
class FakeElement {
  attributes = new Map<string, string>();
  getAttribute = (name: string) => this.attributes.get(name) ?? null;
  hasAttribute = (name: string) => this.attributes.has(name);
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value);
  removeAttribute = (name: string) => void this.attributes.delete(name);
}

let Gallery: new () => HTMLElement;
beforeAll(async () => {
  vi.stubGlobal("HTMLElement", FakeElement);
  Gallery = (await import("../src/gallery-elements.js")).JamwidgetsGalleryElement;
});

// What Solid 1 does with every attribute it is given, and React 19 with those
// that name a property. A property with only a getter threw, and drew nothing.
it("takes what it shows as properties too", () => {
  const gallery = Object.assign(new Gallery(), {
    siteKey: "sk-test",
    slug: "field-notes",
    endpoint: "https://jamwidgets.test",
    tag: undefined,
    seed: "a",
    deepLink: "",
  });
  const kept = () => Object.fromEntries((gallery as unknown as FakeElement).attributes);
  expect(kept()).toEqual({
    "site-key": "sk-test",
    slug: "field-notes",
    endpoint: "https://jamwidgets.test",
    seed: "a",
    "deep-link": "",
  });
  Object.assign(gallery, { endpoint: undefined, deepLink: false, tag: "portraits" });
  expect(kept()).toEqual({ "site-key": "sk-test", slug: "field-notes", seed: "a", tag: "portraits" });
  expect(gallery).toMatchObject({ siteKey: "sk-test", slug: "field-notes", endpoint: undefined, deepLink: false, tag: "portraits" });
});
