import { r2, R2_BUCKET_NAME } from "../config/r2.js";
import { R2AudioStorage } from "./storage.js";

export const audioStorage = new R2AudioStorage(
  r2,
  R2_BUCKET_NAME!
);