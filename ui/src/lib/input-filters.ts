export function digitsOnly(value: string, max?: number): string {
  const digits = value.replace(/\D/g, "");
  return max === undefined ? digits : digits.slice(0, max);
}

export function noSpaces(value: string): string {
  return value.replace(/\s/g, "");
}

export function regionChars(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]/g, "");
}

export function hexChars(value: string): string {
  return value.replace(/[^0-9a-fA-F-]/g, "");
}

export function headerNameChars(value: string): string {
  return value.replace(/[^!#$%&'*+\-.^_`|~0-9A-Za-z]/g, "");
}

export function recoveryCodeChars(value: string): string {
  return value.replace(/[^0-9A-Za-z-]/g, "");
}

export function deviceNameChars(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 63);
}
