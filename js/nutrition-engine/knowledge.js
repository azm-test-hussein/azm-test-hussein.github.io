// AZM 2.0 N1 – Wissensbasis der Ernährungsengine (rein, ohne DOM/Netz).
// Jede Zahl der Engine steht hier: entweder mit Quelle (SOURCES.id + Geltungsbereich) oder als H_DEV
// (Produkt-Heuristik für die Entwicklung, NICHT freigegeben) mit kurzer Begründung.
// Prüfstatus der Quellen:
//  VERIFIED_ABSTRACT  = Abstract bzw. offizielle Seite in dieser Sitzung gelesen
//  VERIFIED_SECONDARY = über eine verlässliche Sekundärquelle bestätigt (Primärtext nicht gelesen)
//  CITED_NOT_VERIFIED = zitiert, aber nicht geprüft → in der App nur „Orientierung, ungeprüft“
// Menschlich lesbare Fassung: audit/AZM_N1_KNOWLEDGE_BASE.md (Projektablage).

export const KNOWLEDGE_VERSION = 'n1-kb-0.1.0';
export const KNOWLEDGE_CHECKED_AT = '2026-12-13';
export const SOURCE_STATUS = Object.freeze(['VERIFIED_ABSTRACT', 'VERIFIED_SECONDARY', 'CITED_NOT_VERIFIED']);
/** Anzeige-Label je Prüfstatus (deutsch, verbindlich). */
export const STATUS_LABEL = Object.freeze({
  VERIFIED_ABSTRACT: 'Quelle geprüft',
  VERIFIED_SECONDARY: 'Quelle über Sekundärquelle bestätigt',
  CITED_NOT_VERIFIED: 'Orientierung, ungeprüft',
});
/** Markierung für Produkt-Heuristiken ohne Quelle. */
export const H_DEV = 'H_DEV';

/**
 * @typedef {{ id: string, citation: string, url: string, doi: string|null, pmid: string|null, supports: string,
 *   scope: string, status: 'VERIFIED_ABSTRACT'|'VERIFIED_SECONDARY'|'CITED_NOT_VERIFIED', checkedAt: string }} KnowledgeSource
 */
const C = KNOWLEDGE_CHECKED_AT;
/** @type {ReadonlyArray<Readonly<KnowledgeSource>>} */
export const SOURCES = Object.freeze([
  { id: 'MIFFLIN_1990', citation: 'Mifflin MD, St Jeor ST, Hill LA, Scott BJ, Daugherty SA, Koh YO. A new predictive equation for resting energy expenditure in healthy individuals. Am J Clin Nutr. 1990;51(2):241–247.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/2305711/', doi: '10.1093/ajcn/51.2.241', pmid: '2305711',
    supports: 'Ruheenergieumsatz: Männer 10·kg + 6,25·cm − 5·Jahre + 5; Frauen … − 161 (Schätzung, R² 0,71).',
    scope: '498 gesunde Erwachsene 19–78 Jahre, normalgewichtig und adipös; nicht für Kinder, Schwangere, Kranke.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'FAO_WHO_UNU_2004', citation: 'FAO/WHO/UNU. Human energy requirements. Report of a Joint FAO/WHO/UNU Expert Consultation, Rome, 17–24 October 2001. FAO Food and Nutrition Technical Report Series 1. Rome: FAO; 2004.',
    url: 'https://www.fao.org/4/Y5686e/y5686e07.htm', doi: null, pmid: null,
    supports: 'PAL-Kategorien Tabelle 5.3: sitzend/leicht 1,40–1,69; aktiv 1,70–1,99; sehr aktiv 2,00–2,40; > 2,40 langfristig schwer aufrechtzuerhalten.',
    scope: 'Gesunde Erwachsene, Bevölkerungsebene (Gruppenmittel, keine Individualmessung).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'DGE_ENERGY_FAQ', citation: 'Deutsche Gesellschaft für Ernährung (DGE). FAQ Energiezufuhr (Richtwerte, PAL-Konzept).',
    url: 'https://www.dge.de/gesunde-ernaehrung/faq/energiezufuhr/', doi: null, pmid: null,
    supports: 'PAL-Beispiele 1,2–2,4; Sport 30–60 min an 4–5 Tagen: zusätzlich 0,3 PAL-Einheiten; Richtwerte nur Orientierung; individuelle Streuung bis ~1.900 kcal/Tag.',
    scope: 'Erwachsene in Deutschland, Orientierungswerte (Referenzpersonen).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'DGE_PROTEIN', citation: 'DGE. Ausgewählte Fragen und Antworten zu Protein und unentbehrlichen Aminosäuren (FAQ, 2021); Referenzwerte Protein (Überarbeitung 2017).',
    url: 'https://www.dge.de/fileadmin/dok/gesunde-ernaehrung/faq/DGE-FAQ-Protein-2021.pdf', doi: null, pmid: null,
    supports: 'Erwachsene 19 bis < 65: 0,8 g/kg/Tag; ab 65: Schätzwert 1,0 g/kg; bezogen auf Normalgewicht (BMI 18,5–24,9, bei Übergewicht Gewicht bei BMI 22); ambitionierte Sportler (≥ 5 h/Woche) ggf. 1,2–2,0 g/kg (Verweis ISSN/ACSM).',
    scope: 'Gesunde Erwachsene; nicht bei Krankheiten mit verändertem Bedarf.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'DGE_FAT_CHO_2011', citation: 'DGE. DGE-Position: Richtwerte für die Energiezufuhr aus Kohlenhydraten und Fett. Bonn, Januar 2011.',
    url: 'https://www.dge.de/fileadmin/dok/wissenschaft/positionen/DGE-Positionspapier-Richtwerte-Energiezufuhr-KH-und-Fett.pdf', doi: null, pmid: null,
    supports: 'Fett 30 % der Energie, bei hoher körperlicher Aktivität bis 35 %; Kohlenhydrate > 50 % als Rest.',
    scope: 'Gesunde Erwachsene, Bevölkerungsrichtwert.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'DGE_FIBER_2021', citation: 'DGE. Ausgewählte Fragen und Antworten zu Ballaststoffen (FAQ, November 2021).',
    url: 'https://www.dge.de/fileadmin/dok/gesunde-ernaehrung/faq/DGE-FAQ-Ballaststoffe-2021.pdf', doi: null, pmid: null,
    supports: 'Richtwert Erwachsene: mindestens 30 g Ballaststoffe/Tag (≈ 14,6 g/1.000 kcal).',
    scope: 'Gesunde Erwachsene; Richtwert (Orientierung).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'DGE_SALT_2016', citation: 'DGE. Pressemeldung DGE aktuell 03/2016: Speisesalz (2. März 2016).',
    url: 'https://www.dge.de/fileadmin/dok/presse/meldungen/2011-2018/DGE-Pressemeldung-aktuell-03-2016-Speisesalz_01.pdf', doi: null, pmid: null,
    supports: 'Orientierungswert: bis zu 6 g Speisesalz pro Tag.', scope: 'Erwachsene.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'DAG_DDG_DGE_SUGAR_2018', citation: 'Ernst JB, Arens-Azevêdo U, Bitzer B, et al. (DAG, DDG, DGE). Quantitative Empfehlung zur Zuckerzufuhr in Deutschland. Konsensuspapier, 2018 (Kurzfassung Ernährungs Umschau 2/2019).',
    url: 'https://www.kindergesundheit.de/Info/Aktuelles/Archiv/Pressemitteilungen/Quantitative_Empfehlung_zur_Zuckerzufuhr_in_Deutschland.pdf', doi: null, pmid: null,
    supports: 'Freie Zucker < 10 % der Gesamtenergie (≈ 50 g bei 2.000 kcal), Übernahme der WHO-Empfehlung 2015.',
    scope: 'Allgemeinbevölkerung.', status: 'VERIFIED_SECONDARY', checkedAt: C },
  { id: 'DGE_OEGE_VITAMINS_2024', citation: 'DGE, ÖGE. Referenzwerte für die Nährstoffzufuhr. 2. Auflage, 8. aktualisierte Ausgabe, Bonn 2024 (Vitamin C, D, B12; wiedergegeben vom öffentlichen Gesundheitsportal Österreichs).',
    url: 'https://www.gesundheit.gv.at/leben/ernaehrung/info/tagesbedarf-vitamine', doi: null, pmid: null,
    supports: 'Erwachsene 25 bis < 51: Vitamin C M 110 / F 95 mg; Vitamin D 20 µg (Schätzwert, bei fehlender Eigensynthese); Vitamin B12 4,0 µg (Schätzwert).',
    scope: 'Gesunde Erwachsene; Vitamin D gilt bei fehlender körpereigener Bildung.', status: 'VERIFIED_SECONDARY', checkedAt: C },
  { id: 'DGE_OEGE_MINERALS_2024', citation: 'DGE, ÖGE. Referenzwerte für die Nährstoffzufuhr (Stand 16.08.2024), wiedergegeben in: Verbraucherzentrale NRW, Empfehlungen für die Mineralstoffversorgung, August 2024.',
    url: 'https://www.verbraucherzentrale.de/sites/default/files/2024-08/empfehlungen-fuer-die-mineralstoff-versorgung-2024_08_ac.pdf', doi: null, pmid: null,
    supports: 'Calcium 1.000 mg; Magnesium M 350 / F 300 mg (Schätzwerte, Ableitung 2021); Eisen M 11, F prämenopausal 16 / postmenopausal 14 mg (Ableitung 2024); Zink M 11–16, F 7–10 mg je nach Phytatzufuhr; Kalium 4 g (Schätzwert).',
    scope: 'Gesunde Erwachsene.', status: 'VERIFIED_SECONDARY', checkedAt: C },
  { id: 'DGE_REF_2025', citation: 'DGE. Erläuterungen zur 3. Auflage der D-A-CH-Referenzwerte (2025).',
    url: 'https://www.dge.de/fileadmin/dok/wissenschaft/referenzwerte/DGE_Referenzwerte_Erlaeuterungen_zur_3._Auflage_2025.pdf', doi: null, pmid: null,
    supports: 'Änderungsstand: Vitamin E und Jod 2025 neu; Eisen, Phosphor, Fluorid 2024; Energie 2015, Calcium 2013, Zink 2019, Vitamin B12 2018, Magnesium 2021, Vitamin D 2012 (Ableitungsjahre).',
    scope: 'Versionsnachweis, keine Einzelwerte.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'EFSA_DRV_2017', citation: 'EFSA (European Food Safety Authority). Dietary Reference Values for nutrients. Summary report. EFSA Supporting Publications 2017:e15121.',
    url: 'https://www.efsa.europa.eu/en/supporting/pub/e15121', doi: '10.2903/sp.efsa.2017.e15121', pmid: null,
    supports: 'Protein PRI 0,83 g/kg; Fett 20–35 E%; Kohlenhydrate 45–60 E%; Ballaststoffe AI 25 g; PAL 1,4/1,6/1,8/2,0 für die Energie-DRV.',
    scope: 'Gesunde Erwachsene in der EU.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'ISSN_PROTEIN_2017', citation: 'Jäger R, Kerksick CM, Campbell BI, et al. International Society of Sports Nutrition Position Stand: protein and exercise. J Int Soc Sports Nutr. 2017;14:20.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/28642676/', doi: '10.1186/s12970-017-0177-8', pmid: '28642676',
    supports: 'Trainierende: 1,4–2,0 g/kg/Tag; Trainierte in Energierestriktion 2,3–3,1 g/kg; je Mahlzeit ~0,25 g/kg bzw. 20–40 g, verteilt alle 3–4 h.',
    scope: 'Gesunde, trainierende Erwachsene.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'ACSM_AND_DC_2016', citation: 'Thomas DT, Erdman KA, Burke LM. Position of the Academy of Nutrition and Dietetics, Dietitians of Canada, and the American College of Sports Medicine: Nutrition and Athletic Performance. Can J Diet Pract Res. 2016;77(1):54 (zeitgleich J Acad Nutr Diet und Med Sci Sports Exerc).',
    url: 'https://www.dietitians.ca/DietitiansOfCanada/media/Documents/Resources/noap-position-paper.pdf', doi: '10.3148/cjdpr-2015-047', pmid: null,
    supports: 'Protein 1,2–2,0 g/kg/Tag; Kohlenhydrate je Belastung leicht 3–5, moderat 5–7, hoch 6–10, sehr hoch 8–12 g/kg; Fett chronisch nicht < 20 % der Energie; ~0,3 g/kg Protein nach Training und alle 3–5 h.',
    scope: 'Erwachsene Sportlerinnen und Sportler.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'MORTON_2018', citation: 'Morton RW, Murphy KT, McKellar SR, et al. A systematic review, meta-analysis and meta-regression of the effect of protein supplementation on resistance training-induced gains in muscle mass and strength in healthy adults. Br J Sports Med. 2018;52(6):376–384.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', doi: '10.1136/bjsports-2017-097608', pmid: '28698222',
    supports: 'Über ~1,62 g/kg/Tag kein weiterer Zuwachs fettfreier Masse; 95-%-KI 1,03–2,20 g/kg.',
    scope: 'Gesunde Erwachsene mit Krafttraining (49 Studien, n = 1.863).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'HELMS_2014', citation: 'Helms ER, Aragon AA, Fitschen PJ. Evidence-based recommendations for natural bodybuilding contest preparation: nutrition and supplementation. J Int Soc Sports Nutr. 2014;11:20.',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4033492', doi: '10.1186/1550-2783-11-20', pmid: '24864135',
    supports: 'Gewichtsverlust ~0,5–1 % Körpergewicht/Woche; Protein 2,3–3,1 g/kg fettfreie Masse; Fett 15–30 % der Energie; 3–6 Mahlzeiten.',
    scope: 'Natürliche Bodybuilder in der Wettkampfvorbereitung (trainierte Erwachsene).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'IRAKI_2019', citation: 'Iraki J, Fitschen P, Espinar S, Helms E. Nutrition Recommendations for Bodybuilders in the Off-Season: A Narrative Review. Sports (Basel). 2019;7(7):154.',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6680710', doi: '10.3390/sports7070154', pmid: '31247944',
    supports: 'Zunahme ~0,25–0,5 % Körpergewicht/Woche (Anfänger/Fortgeschrittene); Überschuss ~10–20 % über Erhalt; Protein 1,6–2,2 g/kg; Fett 0,5–1,5 g/kg; KH ≥ 3–5 g/kg; 3–6 Mahlzeiten, 0,40–0,55 g/kg Protein je Mahlzeit.',
    scope: 'Bodybuilder außerhalb der Wettkampfphase (trainierte Erwachsene).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'SCHOENFELD_ARAGON_2018', citation: 'Schoenfeld BJ, Aragon AA. How much protein can the body use in a single meal for muscle-building? Implications for daily protein distribution. J Int Soc Sports Nutr. 2018;15:10.',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5828430', doi: '10.1186/s12970-018-0215-1', pmid: '29497353',
    supports: '~0,4 g/kg je Mahlzeit über mindestens 4 Mahlzeiten (≥ 1,6 g/kg/Tag); bis 2,2 g/kg → ~0,55 g/kg je Mahlzeit.',
    scope: 'Krafttrainierende Erwachsene, Ziel Muskelaufbau.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'HALL_2011', citation: 'Hall KD, Sacks G, Chandramohan D, et al. Quantification of the effect of energy imbalance on bodyweight. Lancet. 2011;378(9793):826–837.',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3880593', doi: '10.1016/S0140-6736(11)60812-X', pmid: '21872751',
    supports: 'Gewicht reagiert langsam (Halbwertszeit ~1 Jahr); statische „3.500-kcal-Regel“ ungenau, weil sie Anpassungen ignoriert; dynamisches Modell nötig.',
    scope: 'Erwachsene, Modell auf Bevölkerungs- und Individualebene.', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'COMPENDIUM_2024', citation: 'Herrmann SD, Willis EA, Ainsworth BE, et al. 2024 Adult Compendium of Physical Activities: A third update of the energy costs of human activities. J Sport Health Sci. 2024;13(1):6–12.',
    url: 'https://pacompendium.com/conditioning-exercise', doi: '10.1016/j.jshs.2023.10.010', pmid: '38242596',
    supports: '1 MET ≈ 1,0 kcal/kg/h; leicht 1,6–2,9, moderat 3,0–5,9, intensiv ≥ 6,0 MET; Code 02054 Krafttraining mehrere Übungen 8–15 Wdh. 3,5 MET; 02050 kräftig 6,0 MET.',
    scope: 'Erwachsene 18–65; Standard-MET (nicht individuell gemessen).', status: 'VERIFIED_ABSTRACT', checkedAt: C },
  { id: 'NASEM_ALA_AI', citation: 'Institute of Medicine (NASEM). Dietary Reference Intakes for Energy, Carbohydrate, Fiber, Fat, Fatty Acids, Cholesterol, Protein, and Amino Acids. 2002/2005 (Adequate Intake α-Linolensäure M 1,6 g / F 1,1 g).',
    url: 'https://nap.nationalacademies.org/catalog/10490', doi: '10.17226/10490', pmid: null,
    supports: 'Bisheriger App-Wert Omega-3 1,6/1,1 g (vermutlich ALA-AI); in dieser Sitzung NICHT geprüft.',
    scope: 'Gesunde Erwachsene (USA/Kanada).', status: 'CITED_NOT_VERIFIED', checkedAt: C },
].map((s) => Object.freeze(/** @type {KnowledgeSource} */ (s))));

/** @param {string} id */
export const sourceById = (id) => SOURCES.find((s) => s.id === id) || null;

/**
 * Parameter-Register. Jede Zahl der Engine hat hier genau einen Eintrag.
 * source: Quellen-ID (Wert steht dort oder liegt im dort genannten Bereich) ODER hDev: Begründung der Produkt-Heuristik.
 * @typedef {{ value: any, unit: string, source: string|null, hDev: string|null, scope: string }} Param
 */
/** @type {(value: any, unit: string, source: string, scope: string) => Param} */
const S = (value, unit, source, scope) => ({ value, unit, source, hDev: null, scope });
/** @type {(value: any, unit: string, reason: string, scope?: string) => Param} */
const H = (value, unit, reason, scope = 'AZM-Entwicklung, nicht freigegeben') => ({ value, unit, source: null, hDev: reason, scope });
const RULES = 'AZM-Produktregel aus js/nutrition-rules.js (vorläufig, verbindlich übernommen)';

export const PARAMS = Object.freeze(/** @type {Record<string, Param>} */ ({
  // Energie
  mifflin: S({ kg: 10, cm: 6.25, age: -5, m: 5, f: -161 }, 'kcal/Tag', 'MIFFLIN_1990', 'Erwachsene 19–78, gesund'),
  palRange: S([1.4, 2.4], 'PAL', 'FAO_WHO_UNU_2004', 'Langfristig tragbare PAL-Werte freilebender Erwachsener'),
  palCategories: S({ sedentary: [1.4, 1.69], active: [1.7, 1.99], vigorous: [2.0, 2.4] }, 'PAL', 'FAO_WHO_UNU_2004', 'Lebensstil-Kategorien Erwachsener'),
  sportPalAddon: S(0.3, 'PAL', 'DGE_ENERGY_FAQ', 'Sport 30–60 min, 4–5×/Woche; nur im Modus PAL_INCLUDES_TRAINING als Erklärung, nie zusätzlich zu Einheitenenergie'),
  activityPal: S({ sitting: 1.4, light: 1.6, active: 1.8, very: 2.0 }, 'PAL', 'DGE_ENERGY_FAQ', 'Bedarfsrechner-Antwort „Alltag ohne Training“ → Grundwert (DGE-Stufen: sitzend 1,4–1,5; zeitweise gehend/stehend 1,6–1,7; überwiegend gehend/stehend 1,8–1,9; körperlich anstrengend 2,0–2,4; jeweils unteres Ende)'),
  sportPalSteps: H([{ upTo: 0, add: 0 }, { upTo: 2, add: 0.1 }, { upTo: 4, add: 0.2 }, { upTo: 99, add: 0.3 }], 'PAL', 'Training pro Woche → Zuschlag, gestaffelt bis zum DGE-Wert sportPalAddon (+0,3 bei 4–5 Einheiten); konservativ: volle 0,3 erst ab 5 Einheiten'),
  basePalMax: H(2.0, 'PAL', 'Grund-PAL ohne Sport: Obergrenze so gewählt, dass Sport (DGE +0,3) die FAO-Obergrenze 2,4 nicht übersteigt (2,0 + 0,3 < 2,4) – konservativ'),
  metKcalPerKgH: S(1.0, 'kcal/kg/h je MET', 'COMPENDIUM_2024', 'Standard-MET, keine Individualmessung'),
  metStrength: S(3.5, 'MET', 'COMPENDIUM_2024', 'Code 02054 (mehrere Übungen, 8–15 Wdh.); bewusst niedriger Wert statt 02050 (6,0)'),
  metCardio: H({ easy: 3.0, moderate: 4.5 }, 'MET', 'Cardio-Modalität unbekannt: Wert am unteren Ende bzw. in der Mitte des Compendium-Bands „moderat“ 3,0–5,9 gewählt (Band: COMPENDIUM_2024)'),
  // Ziel-Energie
  lossShare: H(0.15, 'Anteil TEE', RULES),
  lossMax: H(500, 'kcal/Tag', RULES),
  minKcal: H(1200, 'kcal/Tag', RULES + ' – Ausschlussgrenze, kein Sicherheitsnachweis darüber'),
  gainShare: S(0.10, 'Anteil TEE', 'IRAKI_2019', 'Unteres Ende 10–20 % Überschuss; Bodybuilder Off-Season'),
  gainMaxSurplus: H(300, 'kcal/Tag', RULES + ' (gainSurplus) – Deckel für den Startüberschuss'),
  gainShareMax: S(0.20, 'Anteil TEE', 'IRAKI_2019', 'Obergrenze 10–20 % Überschuss, Deckel für Anpassungen'),
  rateLoss: S([0.5, 1.0], '% KG/Woche', 'HELMS_2014', 'Trainierte Erwachsene in Diät; Allgemeinbevölkerung nicht untersucht'),
  rateGain: S([0.25, 0.5], '% KG/Woche', 'IRAKI_2019', 'Anfänger/Fortgeschrittene; Fortgeschrittene konservativer'),
  rateKeep: H([-0.25, 0.25], '% KG/Woche', 'Toleranzband für „halten“; Spiegel der unteren Zunahmerate (IRAKI_2019), keine Quelle für Erhalt'),
  adultAge: H(18, 'Jahre', RULES + ' (Mifflin nur an Erwachsenen entwickelt)'),
  noLossFromAge: H(65, 'Jahre', RULES),
  bmiUnder: H(18.5, 'kg/m²', RULES),
  bmiLossMin: H(25, 'kg/m²', RULES),
  // Makros
  proteinRange: S({ gain: [1.6, 2.2], keep: [1.4, 2.0], lose: [1.2, 2.0] }, 'g/kg/Tag', 'ISSN_PROTEIN_2017',
    'gain: MORTON_2018/IRAKI_2019; keep: ISSN 1,4–2,0; lose: ACSM_AND_DC_2016 1,2–2,0 (höher bei Energierestriktion möglich; ISSN 2,3–3,1 nur Trainierte)'),
  proteinPoint: H({ gain: 1.8, keep: 1.6, lose: 2.0 }, 'g/kg/Tag', 'Punktwert innerhalb der Quellbereiche: keep = Morton-Bruchpunkt ~1,6; gain Mitte; lose oberes Ende (Muskelerhalt im Defizit), = bisherige AZM-Regel 2,0'),
  proteinFloor: S({ adult: 0.8, from65: 1.0 }, 'g/kg/Tag', 'DGE_PROTEIN', 'Untergrenze, nie unterschritten'),
  proteinRefBmi: H(25, 'kg/m²', 'Ab BMI 30 wird Protein auf das Gewicht bei BMI 25 bezogen (DGE bezieht auf Normalgewicht; Sportquellen auf Körpergewicht – Kompromiss)'),
  proteinRefFromBmi: H(30, 'kg/m²', 'Schwelle für das Referenzgewicht, siehe proteinRefBmi'),
  fatShare: H(0.25, 'Anteil Energie', 'Punktwert zwischen ACSM-Untergrenze 20 % und DGE 30–35 %; = bisherige AZM-Regel'),
  fatShareMin: S(0.20, 'Anteil Energie', 'ACSM_AND_DC_2016', 'Sportler: chronisch nicht unter 20 %'),
  fatShareMax: S(0.35, 'Anteil Energie', 'EFSA_DRV_2017', 'Obergrenze 20–35 E% (DGE: bis 35 % bei hoher Aktivität)'),
  fatMinPerKg: S(0.5, 'g/kg/Tag', 'IRAKI_2019', 'Untergrenze 0,5–1,5 g/kg (Bodybuilder)'),
  carbsSportOrientation: S({ light: [3, 5], moderate: [5, 7] }, 'g/kg/Tag', 'ACSM_AND_DC_2016', 'Nur Hinweis, kein Ziel'),
  fiberMin: S(30, 'g/Tag', 'DGE_FIBER_2021', 'Erwachsene, Richtwert'),
  energyPerGram: H({ protein: 4, carbs: 4, fat: 9 }, 'kcal/g', 'Atwater-Faktoren wie in js/nutrition-rules.js macroKcal (Quelle dort nicht hinterlegt)'),
  // Mahlzeiten
  mealsRange: S([3, 6], 'Mahlzeiten/Tag', 'IRAKI_2019', 'Auch HELMS_2014: 3–6 Mahlzeiten'),
  mealsDefault: H(4, 'Mahlzeiten/Tag', 'Vier Mahlzeiten wegen Proteinverteilung (SCHOENFELD_ARAGON_2018: ≥ 4 Mahlzeiten)'),
  proteinPerMealMin: S(0.25, 'g/kg je Mahlzeit', 'ISSN_PROTEIN_2017', 'Nur Hinweis bei Unterschreitung'),
  tolerance: H({ kcalPct: 5, proteinMinPct: 95 }, '%', 'Toleranz für den Mahlzeitenplaner: kcal ±5 %, Protein mindestens 95 % des Tagesziels'),
  // Trainings-/Ruhetage
  dayShiftPct: H(0.10, 'Anteil Tagesenergie', 'Verschiebung Trainingstag +x / Ruhetag −x·t/r nur über Kohlenhydrate, Wochensumme konstant; keine Quelle'),
  // Trend / Anpassung
  trendMinDays: H(14, 'Tage', 'Mindestspanne dokumentierter Wiegungen (Wasser-/Glykogenschwankungen; HALL_2011: Gewicht reagiert langsam)'),
  trendMinWeighIns: H(6, 'Wiegungen', 'Mindestanzahl dokumentierter Wiegungen für Regression'),
  trendWindowDays: H(28, 'Tage', 'Auswertungsfenster'),
  trendMinIntakeDays: H(10, 'Tage', 'Mindestens 10 vollständig dokumentierte Ernährungstage im Fenster'),
  trendAdherencePct: H(10, '%', 'Weicht die dokumentierte Zufuhr > 10 % vom Ziel ab, wird nicht das Ziel geändert'),
  trendStepKcal: H(100, 'kcal/Tag', 'Kleiner, iterativer Schritt statt Umrechnung über kcal/kg (HALL_2011)'),
  trendMaxJumpPctPerDay: H(2, '% KG/Tag', 'Plausibilitätsgrenze zwischen aufeinanderfolgenden Wiegungen'),
  trendKeepMaxPct: H(0.10, 'Anteil TEE', 'Anpassungsgrenze bei „halten“: höchstens ±10 % um die Schätzung'),
}));

/** @param {string} id */
export function param(id) {
  const p = /** @type {Record<string, Param>} */ (PARAMS)[id];
  if (!p) throw new Error(`Unbekannter Parameter: ${id}`);
  return p.value;
}
/** Quellen-IDs zu Parametern (für sources[] in Ergebnissen). @param {string[]} ids */
export function sourcesOf(ids) {
  const out = new Set();
  for (const id of ids) {
    const p = /** @type {Record<string, Param>} */ (PARAMS)[id];
    if (p && p.source) out.add(p.source);
  }
  return [...out].sort();
}

/**
 * Mikronährstoff-Referenzliste (Erwachsene). kind: 'min' Zufuhrziel, 'max' Obergrenze, 'share_max' Anteil der Energie.
 * Keine Supplementdosierung: Werte beschreiben Zufuhr über Lebensmittel.
 * @typedef {{ key: string, label: string, unit: string, m: number, f: number, kind: 'min'|'max'|'share_max', source: string, status: string, note?: string }} MicroRef
 */
/** @type {ReadonlyArray<Readonly<MicroRef>>} */
export const MICRO_REFERENCES = Object.freeze([
  { key: 'fiber', label: 'Ballaststoffe', unit: 'g', m: 30, f: 30, kind: 'min', source: 'DGE_FIBER_2021', status: 'VERIFIED_ABSTRACT' },
  { key: 'sugar', label: 'Freie Zucker', unit: 'Anteil Energie', m: 0.10, f: 0.10, kind: 'share_max', source: 'DAG_DDG_DGE_SUGAR_2018', status: 'VERIFIED_SECONDARY', note: '< 10 % der Energie (≈ 50 g bei 2.000 kcal)' },
  { key: 'salt', label: 'Salz', unit: 'g', m: 6, f: 6, kind: 'max', source: 'DGE_SALT_2016', status: 'VERIFIED_ABSTRACT' },
  { key: 'vitD', label: 'Vitamin D', unit: 'µg', m: 20, f: 20, kind: 'min', source: 'DGE_OEGE_VITAMINS_2024', status: 'VERIFIED_SECONDARY', note: 'Schätzwert bei fehlender Eigensynthese; über Lebensmittel meist nicht erreichbar – keine Supplementempfehlung durch AZM' },
  { key: 'b12', label: 'Vitamin B12', unit: 'µg', m: 4, f: 4, kind: 'min', source: 'DGE_OEGE_VITAMINS_2024', status: 'VERIFIED_SECONDARY', note: 'Schätzwert' },
  { key: 'vitC', label: 'Vitamin C', unit: 'mg', m: 110, f: 95, kind: 'min', source: 'DGE_OEGE_VITAMINS_2024', status: 'VERIFIED_SECONDARY' },
  { key: 'magnesium', label: 'Magnesium', unit: 'mg', m: 350, f: 300, kind: 'min', source: 'DGE_OEGE_MINERALS_2024', status: 'VERIFIED_SECONDARY', note: 'Schätzwert' },
  { key: 'zinc', label: 'Zink', unit: 'mg', m: 14, f: 8, kind: 'min', source: 'DGE_OEGE_MINERALS_2024', status: 'CITED_NOT_VERIFIED', note: 'Bereich M 11–16 / F 7–10 mg je nach Phytatzufuhr bestätigt; Zuordnung 14/8 = mittlere Phytatzufuhr nicht geprüft' },
  { key: 'iron', label: 'Eisen', unit: 'mg', m: 11, f: 16, kind: 'min', source: 'DGE_OEGE_MINERALS_2024', status: 'VERIFIED_SECONDARY', note: 'Frauen prämenopausal 16, postmenopausal 14 mg (Ableitung 2024); App-Altwert 15 mg' },
  { key: 'calcium', label: 'Calcium', unit: 'mg', m: 1000, f: 1000, kind: 'min', source: 'DGE_OEGE_MINERALS_2024', status: 'VERIFIED_SECONDARY' },
  { key: 'potassium', label: 'Kalium', unit: 'mg', m: 4000, f: 4000, kind: 'min', source: 'DGE_OEGE_MINERALS_2024', status: 'VERIFIED_SECONDARY', note: 'Schätzwert' },
  { key: 'omega3', label: 'Omega-3 (α-Linolensäure)', unit: 'g', m: 1.6, f: 1.1, kind: 'min', source: 'NASEM_ALA_AI', status: 'CITED_NOT_VERIFIED', note: 'Bisheriger App-Wert, nicht geprüft' },
].map((x) => Object.freeze(/** @type {MicroRef} */ (x))));

/**
 * Mikronährstoff-Referenzen nach Geschlecht, mit Anzeige-Label des Prüfstatus.
 * @param {'m'|'f'} sex @param {{ kcal?: number }} [o] kcal wandelt Anteilsgrenzen (Zucker) in Gramm um.
 */
export function microTargets(sex, o = {}) {
  if (sex !== 'm' && sex !== 'f') return { ok: false, code: 'INVALID_INPUT', items: [] };
  const items = MICRO_REFERENCES.map((r) => {
    const v = r[sex];
    const grams = r.kind === 'share_max' && typeof o.kcal === 'number' && o.kcal > 0 ? Math.round((v * o.kcal) / 4) : null;
    return { key: r.key, label: r.label, unit: r.kind === 'share_max' ? 'g' : r.unit, value: r.kind === 'share_max' ? grams : v, share: r.kind === 'share_max' ? v : null,
      kind: r.kind === 'share_max' ? 'max' : r.kind, source: r.source, status: r.status, display: STATUS_LABEL[/** @type {'VERIFIED_ABSTRACT'} */ (r.status)],
      unverified: r.status === 'CITED_NOT_VERIFIED', note: r.note || null };
  });
  return { ok: true, code: 'MICRO_REFERENCES', sex, items, orientationOnly: true, supplementDosing: false, sources: [...new Set(items.map((i) => i.source))].sort() };
}
