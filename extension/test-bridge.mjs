// Only in the TEST build: the stand-in editor takes the place of the page's editor.
import "./catalog-first.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";

globalThis.__GKC_TEST_BRIDGE__ = new FakeBridge();
