// Imported FIRST by the browser entry: several SDK modules look things up in the catalog while
// they load, and in a browser there is no catalog file to read — so it is put in place before them.
import catalog from "../src/data/catalog.json";
import { setCatalog } from "../src/catalog.mjs";

setCatalog(catalog);
