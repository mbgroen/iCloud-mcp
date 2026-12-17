declare module 'timezones-ical-library' {
  export function tzlib_get_ical_block(tz: string, jsonType?: boolean): [string, string] | string;
  export function tzlib_get_timezones(jsonType?: boolean): string[];
}
