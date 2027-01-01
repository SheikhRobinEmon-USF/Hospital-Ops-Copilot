/**
 * Port of analytics/names.py: display formatting for the upper-case hospital names in the cost
 * reports. Keeps acronyms and initials upper case, short connecting words lower case, handles "Mc".
 */

const ACRONYMS = new Set(
  "AHN AMG ARH BHC BHMC CHI DBA HCA IU JFK LLC LSU MUSC OSF OU PAM SSM UAB UBH UC UCLA UCSF UH UNC UPMC USA UT UVA VA WCA".split(" "),
);
const BRANDS = new Map(
  (
    "AdventHealth AllianceHealth AtlantiCare BronxCare CentraCare ContinueCare CoxHealth CuraHealth FirstHealth " +
    "HealthBridge HealthONE HonorHealth LifeCare MaineHealth MarinHealth MedStar MemorialCare MetroHealth " +
    "MultiCare OhioHealth ProMedica ThedaCare TidalHealth UCHealth UnityPoint"
  )
    .split(" ")
    .map((b) => [b.toUpperCase(), b]),
);
const WORD_ABBREVIATIONS = new Set("BLVD CNTR CNTY CTR CTY DR FT HLTH HSP HWY JR LTTL MR MRS MT PKWY RD SKY SR ST SVCS SYS".split(" "));
const SMALL_WORDS = new Set("AND AT FOR IN OF ON THE".split(" "));

const capitalize = (w: string) => w.charAt(0) + w.slice(1).toLowerCase();

function word(token: string, first: boolean, afterApostrophe: boolean): string {
  const up = token.toUpperCase();
  if (afterApostrophe && up.length <= 2) return up.toLowerCase();
  if (ACRONYMS.has(up)) return up;
  const brand = BRANDS.get(up);
  if (brand) return brand;
  if (WORD_ABBREVIATIONS.has(up)) return capitalize(up);
  if (!first && SMALL_WORDS.has(up)) return up.toLowerCase();
  const noVowel = !/[AEIOU]/.test(up);
  if (up.length === 1 || (noVowel && (!up.includes("Y") || up.length <= 3))) return up;
  if (up.startsWith("MC") && up.length > 3) return "Mc" + capitalize(up.slice(2));
  return capitalize(up);
}

/** "UPMC CHAUTAUQUA AT WCA" -> "UPMC Chautauqua at WCA". */
export function displayName(name: string): string {
  const s = name.split(/\s+/).filter(Boolean).join(" ");
  const start = s.search(/[A-Za-z]/);
  return s.replace(/[A-Za-z]+/g, (m, offset: number) => word(m, offset === start, offset > 0 && s[offset - 1] === "'"));
}
