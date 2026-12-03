import { localeKeys } from './keys.mjs';

// Contiguous key runs keep each locale's original enumeration order. Zero
// represents an exact match with the base locale, never a missing translation.
function expandWebLocale(runs, values, base) {
    const entries = [];
    let offset = 0;
    for (const [start, count] of runs) {
        for (let index = start; index < start + count; index++) {
            const key = localeKeys[index];
            const value = values[offset++];
            entries.push([key, value === 0 ? base[key] : value]);
        }
    }
    return Object.freeze(Object.fromEntries(entries));
}

export { expandWebLocale };
