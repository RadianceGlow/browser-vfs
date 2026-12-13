export const admissionParentKey = "admission.parent";
export const idLengthKey = "display.idLength";
export const defaultIdLength = 6;
export const fullIdLength = 26;

export function isIdLength(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= fullIdLength;
}
