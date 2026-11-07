/*============================================================================
VOCAB DATA
vocabDataLSA (vocab/vocabDataLSA.js - the only data file the site loads;
see its header for how to update it)
is the single source of truth for every word. A word's `course` array lists
the course(s) it is taught in - "LSA - <unit>.<section>" (Latin Study Aid's
own grammar course, e.g. "LSA - 10.3"), "DCC - <frequency rank>" (the DCC
Core Vocabulary) and "DRC - <chapter>" (De Romanis, used with permission
from Bloomsbury) - and `domain` lists its topical domain(s). Words with an empty `course`
array belong to no selectable course and only appear under "All Words".
`index` is globally unique across every word.
============================================================================*/

// filterType tells the rest of the site what kind of progress-cap control a
// course needs: "checkbox" (a manageable number of units, one checkbox each
// - LSA's 14 grammar-course units, De Romanis's 16 chapters), "range" (too many units to list
// individually - DCC's 997 frequency ranks get a min/max range instead) or
// "none" (no chapter concept at all - the "All Words" pseudo-course, which
// unions every word regardless of course tags). quickSelectSize is how many
// units the flashcards/tester "quick select" buttons group together.
const COURSES = {
    lsa: {
        key: "lsa",
        label: "Latin Study Aid",
        short: "LSA",
        coursePrefix: "LSA",
        unitLabel: "Unit",
        unitLabelPlural: "Units",
        hasSelector: true,
        filterType: "checkbox",
        maxUnit: 14,
        quickSelectSize: 5
    },
    dr: {
        key: "dr",
        label: "De Romanis",
        short: "De Romanis",
        coursePrefix: "DRC",
        unitLabel: "Chapter",
        unitLabelPlural: "Chapters",
        hasSelector: true,
        filterType: "checkbox",
        maxUnit: 16
    },
    dcc: {
        key: "dcc",
        label: "DCC Core Vocabulary",
        short: "DCC",
        coursePrefix: "DCC",
        unitLabel: "Frequency",
        unitLabelPlural: "Frequency",
        hasSelector: true,
        filterType: "range",
        maxUnit: 997
    },
    all: { key: "all", label: "All Words",       short: "All Words", coursePrefix: null,  hasSelector: false, filterType: "none" }
};

function getActiveCourse() {
    const stored = localStorage.getItem("activeCourse");
    return Object.prototype.hasOwnProperty.call(COURSES, stored) ? stored : "lsa";
}

// A word's `course` array holds entries like "DRC - 14" (course + unit
// number) or "A Level" (course, no unit). Returns the unit number for
// numbered courses, null for un-numbered courses the word belongs to, or
// undefined if the word isn't in that course at all.
function getCourseUnitNumber(word, courseKey) {
    const course = COURSES[courseKey];
    if (!course || !course.coursePrefix || !Array.isArray(word.course)) return undefined;

    const entry = word.course.find(c => c === course.coursePrefix || c.indexOf(course.coursePrefix + " - ") === 0);
    if (entry === undefined) return undefined;

    const parts = entry.split(" - ");
    // LSA entries are "unit.section" (e.g. "10.3"): the unit is the whole
    // number part. Other courses' numbers have no decimal point, so
    // parseInt leaves them unchanged.
    return parts.length === 2 ? parseInt(parts[1], 10) : null;
}

function wordInCourse(word, courseKey) {
    return courseKey === "all" || getCourseUnitNumber(word, courseKey) !== undefined;
}

// Where in Latin Study Aid's grammar course (grammarCourse/) a word is first
// introduced: its "LSA - <unit>.<section>" tag split into
// { unit, section, label }, or null if the word has no LSA tag. Independent
// of the active course, so a word from any course can link to its grammar
// section if it has one.
function getLsaLocation(word) {
    if (!word || !Array.isArray(word.course)) return null;

    for (const entry of word.course) {
        const match = /^LSA - (\d+)\.(\d+)$/.exec(entry);
        if (match) return { unit: Number(match[1]), section: Number(match[2]), label: match[1] + "." + match[2] };
    }
    return null;
}

// The grammar course's folder, resolved from where this script was loaded so
// the same link works from the dashboard and from vocab/*.html alike.
const GRAMMAR_COURSE_ROOT = (function () {
    try {
        return new URL("../grammarCourse/", document.currentScript.src).href;
    } catch (e) {
        return "grammarCourse/";
    }
})();

// URL of the grammar-course section a word is introduced in, e.g.
// ".../grammarCourse/unit10.html#s-10-3" - or null if the word has no LSA tag.
function getGrammarCourseHref(word) {
    const loc = getLsaLocation(word);
    if (!loc) return null;
    return GRAMMAR_COURSE_ROOT + "unit" + String(loc.unit).padStart(2, "0") + ".html#s-" + loc.unit + "-" + loc.section;
}

// Every word belonging to `courseKey`, with `.stage` mutated to that
// course's unit number as a string (matching the old data's convention,
// since checkbox-based stage filters compare against string checkbox
// values); left undefined for courses without a chapter concept ("all").
// This keeps the rest of the site reading word.stage exactly as it always
// has. Mutating the shared vocabDataLSA objects in place (rather than
// cloning per course) also keeps the stable object identity
// vocabTest.html/multiChoice.html rely on for "remove this word once
// answered"/"which option did they click" checks - safe since only one
// course's context is ever active on a page at a time.
function getCourseWords(courseKey) {
    if (courseKey === "all") {
        vocabDataLSA.forEach(word => { word.stage = undefined; });
        return vocabDataLSA.slice();
    }

    const words = [];
    vocabDataLSA.forEach(word => {
        const unit = getCourseUnitNumber(word, courseKey);
        if (unit === undefined) return;
        word.stage = unit === null ? undefined : String(unit);
        words.push(word);
    });
    return words;
}

// A word's `domain` entries are "Field: Subcategory" strings (e.g.
// "Abstract Concepts: Time"). The broad field is everything before the
// first colon - used to group the domain filter/sort UI the same way
// word type groups its subtypes.
function getDomainField(domain) {
    const idx = domain.indexOf(":");
    return idx === -1 ? domain : domain.slice(0, idx).trim();
}

/*============================================================================
CHAPTER/STAGE/FREQUENCY PROGRESS SELECTOR
The user picks "which unit am I up to" on index.html. This is the single
source of truth other pages read from to cap which vocab words they'll show
- see filterVocabUpToChapter(). LSA is a "checkbox" course: one "up to unit
N" cap (getProgressChapter()/setProgressChapter() below). "All Words" has no
selector at all (hasSelector: false) - its full word list is always shown,
uncapped. DCC is a "range" course (too many ranks for a dropdown): the user
picks a min/max frequency range instead (getProgressRange() below).
============================================================================*/

function getMaxChapterForCourse(course) {
    const entry = COURSES[course];
    return (entry && entry.hasSelector) ? entry.maxUnit : 0;
}

function getProgressChapterKey(course) {
    if (course === "clc") return "progressChapterCLC";
    if (course === "dr") return "progressChapterDR";
    return "progressChapter_" + course;
}

function getProgressChapter(course) {
    const activeCourse = course || getActiveCourse();
    const max = getMaxChapterForCourse(activeCourse);
    if (!max) return 0;

    const stored = parseInt(localStorage.getItem(getProgressChapterKey(activeCourse)), 10);
    return (Number.isFinite(stored) && stored >= 1 && stored <= max) ? stored : max;
}

function setProgressChapter(course, chapter) {
    localStorage.setItem(getProgressChapterKey(course), String(chapter));
}

// Range-style courses (DCC) have too many units for a checkbox/dropdown
// list, so instead of a single "up to" cap the user picks a min/max range.
// Defaults to the full range until they've picked one.
function getProgressRange(course) {
    const activeCourse = course || getActiveCourse();
    const max = getMaxChapterForCourse(activeCourse);
    if (!max) return { min: 0, max: 0 };

    const storedMin = parseInt(localStorage.getItem("progressRangeMin_" + activeCourse), 10);
    const storedMax = parseInt(localStorage.getItem("progressRangeMax_" + activeCourse), 10);

    const min = (Number.isFinite(storedMin) && storedMin >= 1 && storedMin <= max) ? storedMin : 1;
    const rawMax = (Number.isFinite(storedMax) && storedMax >= 1 && storedMax <= max) ? storedMax : max;

    return { min: Math.min(min, rawMax), max: Math.max(min, rawMax) };
}

function setProgressRange(course, min, max) {
    localStorage.setItem("progressRangeMin_" + course, String(min));
    localStorage.setItem("progressRangeMax_" + course, String(max));
}

function filterVocabUpToChapter(vocabArray, course) {
    const activeCourse = course || getActiveCourse();
    const courseInfo = COURSES[activeCourse];
    if (!courseInfo || courseInfo.filterType === "none") {
        return vocabArray;
    }

    if (courseInfo.filterType === "range") {
        const range = getProgressRange(activeCourse);
        return vocabArray.filter(word => Number(word.stage) >= range.min && Number(word.stage) <= range.max);
    }

    const chapter = getProgressChapter(activeCourse);
    return vocabArray.filter(word => Number(word.stage) <= chapter);
}

/*============================================================================
VOCAB PROGRESS: {correct, incorrect} PER-WORD TRACKING
One unified store (word.index is globally unique across every course now,
unlike the old per-course scheme), keyed "i" + word.index - so a word's
mastery is shared across every course it appears in. Each entry counts every
attempt rather than just the most recent one, so recommendation/weak-word
features can tell "always gets it right" apart from "keeps getting it
wrong": { correct: 2, incorrect: 1 }.
============================================================================*/

function normalizeWordProgressEntry(entry) {
    if (entry && typeof entry === "object") {
        return {
            correct: Number(entry.correct) || 0,
            incorrect: Number(entry.incorrect) || 0
        };
    }

    // Migrate the legacy boolean format: true meant "last attempt correct".
    if (entry === true) {
        return { correct: 1, incorrect: 0 };
    }

    return { correct: 0, incorrect: 0 };
}

function isWordLearned(entry) {
    return !!entry && entry.correct > 0;
}

function isWeakWord(entry) {
    return !!entry && entry.incorrect > entry.correct;
}

function updateWordCompletion(wordObj, isCorrect) {
    const key = "i" + wordObj.index;

    const entry = normalizeWordProgressEntry(vocabProgress[key]);
    if (isCorrect) {
        entry.correct += 1;
    } else {
        entry.incorrect += 1;
    }

    vocabProgress[key] = entry;
    wordObj.completed = isWordLearned(entry);
    localStorage.setItem("latinVocabProgress", JSON.stringify(vocabProgress));
}

let vocabProgress = {};
let vocabData = [];

function loadVocab() {
    const saved = localStorage.getItem("latinVocabProgress");
    vocabProgress = saved ? JSON.parse(saved) : {};

    vocabData = getCourseWords(getActiveCourse());

    vocabData.forEach(word => {
        const key = "i" + word.index;
        vocabProgress[key] = normalizeWordProgressEntry(vocabProgress[key]);
        word.completed = isWordLearned(vocabProgress[key]);
    });

    // Save it back to local storage just to keep it clean
    localStorage.setItem("latinVocabProgress", JSON.stringify(vocabProgress));
}

/*============================================================================
DEEP LINKS FROM THE GRAMMAR COURSE
grammarCourse/ links to e.g. flashcards.html?course=lsa&unit=5 for "practise
this unit's vocabulary". That switches the active course, raises the user's
own "up to unit" cap if it is below the linked unit (so the unit isn't hidden
by their progress selector), and lets the page preselect just that unit via
getDeepLinkUnit() / applyUnitDeepLink(). Runs before loadVocab() below so the
right course's words get loaded.
============================================================================*/

let deepLinkUnit = null;

(function applyCourseDeepLink() {
    try {
        const params = new URLSearchParams(window.location.search);
        const course = params.get("course");
        if (!course || !Object.prototype.hasOwnProperty.call(COURSES, course)) return;

        localStorage.setItem("activeCourse", course);

        const info = COURSES[course];
        const unit = parseInt(params.get("unit"), 10);
        if (info.filterType === "checkbox" && Number.isFinite(unit) && unit >= 1 && unit <= info.maxUnit) {
            deepLinkUnit = String(unit);
            if (getProgressChapter(course) < unit) setProgressChapter(course, unit);
        }
    } catch (e) {
        // A malformed query string just means no deep link.
    }
})();

// Pages that build stage checkboxes call this once they exist: when the page
// was opened from a grammar-course unit, only that unit stays ticked.
function applyUnitDeepLink() {
    if (deepLinkUnit === null) return;
    document.querySelectorAll(".stageCheckboxes").forEach(cb => { cb.checked = (cb.value === deepLinkUnit); });
}


/*============================================================================
DATA PREPARATION (runs once, just before the first loadVocab())
vocabDataLSA.js can be replaced wholesale with an export from the vocabulary
spreadsheet, so this tidies the result instead of assuming it is perfect:
 - blank rows (no Latin headword) are dropped;
 - a word with no "DCC - <rank>" tag gets one from DCC_RANKS below, matched by
   `index` and checked against the headword, so the DCC course survives an
   export that does not carry the DCC column;
 - anything that needs a human (a duplicate index, a missing English meaning,
   a DCC rank that could not be applied) is listed once in the browser console.
============================================================================*/

// [index, DCC frequency rank, headword]
const DCC_RANKS = [
    ["00001",238,"-ne"], ["00002",4,"-que"], ["00003",307,"-ve"], ["01001",21,"ā"], ["01008",553,"abeō"], ["01027",445,"absum"],
    ["01034",36,"ac"], ["01035",614,"accēdō"], ["01041",799,"accidō"], ["01044",110,"accipiō"], ["01054",587,"ācer"], ["01057",439,"aciēs"],
    ["01065",14,"ad"], ["01072",433,"addō"], ["01073",886,"addūcō"], ["01074",555,"adeō"], ["01075",595,"adeō"], ["01077",959,"adhibeō"],
    ["01080",379,"adhūc"], ["01113",279,"adsum"], ["01123",987,"adveniō"], ["01130",460,"adversus"], ["01132",986,"advertō"], ["01134",965,"aedēs"],
    ["01140",810,"aeger"], ["01141",984,"aegrē"], ["01148",904,"aequē"], ["01151",424,"aequor"], ["01152",610,"aequus"], ["01153",845,"āēr"],
    ["01157",744,"aes"], ["01163",308,"aetās"], ["01164",734,"aeternus"], ["01165",851,"aethēr"], ["01166",875,"aevum"], ["01170",514,"afferō"],
    ["01171",958,"afficiō"], ["01178",324,"ager"], ["01181",578,"agitō"], ["01182",358,"āgmen"], ["01186",69,"agō"], ["01191",406,"aiō"],
    ["01195",925,"albus"], ["01200",367,"aliēnus"], ["01204",763,"aliquandō"], ["01208",77,"aliquis"], ["01210",782,"aliter"], ["01212",37,"alius"],
    ["01217",817,"alō"], ["01219",148,"alter"], ["01223",159,"altus"], ["01230",690,"amīcitia"], ["01232",198,"amīcus"], ["01234",486,"āmittō"],
    ["01235",467,"amnis"], ["01236",219,"amō"], ["01239",116,"amor"], ["01247",915,"amplus"], ["01249",94,"an"], ["01258",493,"anima"],
    ["01260",547,"animal"], ["01262",40,"animus"], ["01265",167,"annus"], ["01266",112,"ante"], ["01275",787,"antequam"], ["01278",617,"antīquus"],
    ["01285",837,"aperiō"], ["01289",830,"appāreō"], ["01292",700,"appellō"], ["01302",916,"aptus"], ["01303",205,"apud"], ["01304",272,"aqua"],
    ["01309",374,"āra"], ["01315",963,"arbitror"], ["01316",468,"arbor"], ["01321",618,"ārdeō"], ["01326",849,"argentum"], ["01331",98,"arma"],
    ["01341",258,"ars"], ["01345",637,"arvum"], ["01346",638,"arx"], ["01348",990,"ascendō"], ["01355",483,"aspiciō"], ["01367",685,"astrum"],
    ["01369",74,"at"], ["01372",35,"atque"], ["01383",546,"auctor"], ["01384",898,"auctōritās"], ["01386",876,"audāx"], ["01387",270,"audeō"],
    ["01388",165,"audiō"], ["01389",556,"auferō"], ["01391",709,"augeō"], ["01397",420,"aura"], ["01399",691,"aureus"], ["01401",366,"auris"],
    ["01403",303,"aurum"], ["01409",24,"aut"], ["01411",123,"autem"], ["01413",543,"auxilium"], ["01421",855,"avis"], ["02007",768,"barbarus"],
    ["02011",408,"beātus"], ["02016",86,"bellum"], ["02020",235,"bene"], ["02021",182,"beneficium"], ["02035",68,"bonus"], ["02036",808,"bōs"],
    ["02040",589,"brevis"], ["02041",992,"breviter"], ["03002",210,"cadō"], ["03004",728,"caecus"], ["03005",415,"caedēs"], ["03006",612,"caedō"],
    ["03007",960,"caelestis"], ["03009",117,"caelum"], ["03019",391,"campus"], ["03022",692,"candidus"], ["03024",687,"canis"], ["03025",389,"canō"],
    ["03030",131,"capiō"], ["03034",124,"caput"], ["03037",572,"careō"], ["03040",254,"carmen"], ["03045",462,"cārus"], ["03052",224,"castrum"],
    ["03053",838,"castus"], ["03054",344,"cāsus"], ["03058",107,"causa"], ["03064",941,"caveō"], ["03066",304,"cēdō"], ["03070",893,"celebrō"],
    ["03071",745,"celer"], ["03073",967,"celeriter"], ["03078",928,"cēnseō"], ["03083",730,"centum"], ["03090",655,"cernō"], ["03092",601,"certē"],
    ["03094",864,"certō"], ["03096",285,"certus"], ["03100",571,"cēterum"], ["03101",596,"cēterus"], ["03105",863,"cibus"], ["03108",814,"cingō"],
    ["03110",779,"cinis"], ["03111",735,"circā"], ["03137",590,"citus"], ["03139",471,"civis"], ["03140",346,"cīvitās"], ["03145",605,"clāmor"],
    ["03148",395,"clārus"], ["03150",505,"classis"], ["03151",392,"claudō"], ["03166",312,"coepī"], ["03171",515,"cōgitō"], ["03176",339,"cōgnōscō"],
    ["03177",250,"cōgō"], ["03179",666,"cohors"], ["03186",820,"colligō"], ["03193",333,"colō"], ["03196",725,"color"], ["03199",405,"coma"],
    ["03200",448,"comes"], ["03213",608,"committō"], ["03222",660,"commūnis"], ["03229",890,"comparō"], ["03238",443,"compōnō"], ["03245",663,"concēdō"],
    ["03264",920,"condīciō"], ["03266",540,"condō"], ["03269",645,"cōnferō"], ["03273",894,"cōnficiō"], ["03278",972,"cōnfiteor"], ["03296",218,"coniūnx"],
    ["03301",905,"cōnor"], ["03313",917,"cōnsequor"], ["03320",217,"cōnsilium"], ["03321",780,"consistō"], ["03334",652,"cōnstituō"], ["03336",731,"cōnstō"],
    ["03338",954,"cōnsuētūdo"], ["03339",321,"cōnsul"], ["03342",757,"cōnsulō"], ["03347",869,"cōnsūmō"], ["03349",615,"contemnō"], ["03358",804,"contineō"],
    ["03359",494,"contingō"], ["03365",271,"contrā"], ["03377",698,"conveniō"], ["03380",834,"convertō"], ["03383",921,"convīvium"], ["03387",331,"cōpia"],
    ["03393",795,"cor"], ["03396",591,"cornu"], ["03398",75,"corpus"], ["03401",870,"corrumpō"], ["03408",109,"crēdō"], ["03410",978,"creō"],
    ["03411",609,"crēscō"], ["03412",475,"crīmen"], ["03429",769,"culpa"], ["03434",10,"cum"], ["03441",292,"cūnctus"], ["03444",906,"cupīdō"],
    ["03446",441,"cupiō"], ["03447",404,"cūr"], ["03448",186,"cūra"], ["03450",743,"curō"], ["03452",562,"currō"], ["03453",491,"currus"],
    ["03454",351,"cursus"], ["03458",622,"custōs"], ["04002",751,"damnō"], ["04003",926,"damnum"], ["04006",46,"dē"], ["04013",155,"dēbeō"],
    ["04016",914,"decem"], ["04017",800,"dēcernō"], ["04018",718,"decet"], ["04033",548,"decus"], ["04039",661,"dēdūcō"], ["04040",653,"dēfendō"],
    ["04042",805,"dēferō"], ["04045",676,"deficiō"], ["04056",150,"deinde"], ["04082",796,"dēnique"], ["04103",802,"dēscendō"], ["04106",544,"dēserō"],
    ["04108",892,"dēsīderō"], ["04111",624,"dēsinō"], ["04120",463,"dēsum"], ["04128",42,"deus"], ["04135",260,"dexter"], ["04140",33,"dīcō"],
    ["04146",54,"diēs"], ["04147",880,"differō"], ["04148",861,"difficilis"], ["04154",956,"dignitās"], ["04155",291,"dīgnus"], ["04165",973,"dīligō"],
    ["04171",777,"dimittō"], ["04178",726,"discēdō"], ["04182",982,"disciplīna"], ["04184",465,"discō"], ["04218",361,"diū"], ["04224",641,"dīversus"],
    ["04225",564,"dīves"], ["04226",628,"dīvidō"], ["04230",712,"dīvitiae"], ["04235",962,"dīvus"], ["04236",28,"dō"], ["04237",393,"doceō"],
    ["04242",785,"doleō"], ["04243",193,"dolor"], ["04244",701,"dolus"], ["04252",241,"dominus"], ["04256",73,"domus"], ["04257",771,"dōnec"],
    ["04258",606,"dōnō"], ["04259",476,"dōnum"], ["04260",975,"dormiō"], ["04262",521,"dubitō"], ["04264",528,"dubius"], ["04267",133,"dūcō"],
    ["04272",383,"dulcis"], ["04273",103,"dum"], ["04276",221,"duo"], ["04283",249,"dūrus"], ["04285",239,"dux"], ["05005",643,"ecce"],
    ["05009",996,"ēdīcō"], ["05011",688,"ēdō"], ["05013",935,"ēdūcō"], ["05017",573,"efficiō"], ["05022",719,"effundō"], ["05025",11,"ego"],
    ["05027",912,"ēgredior"], ["05028",860,"ēgregius"], ["05039",942,"ēligō"], ["05056",57,"enim"], ["05061",97,"eō"], ["05062",470,"eō"],
    ["05067",951,"epistula"], ["05070",296,"eques"], ["05076",248,"equus"], ["05078",134,"ergō"], ["05080",349,"ēripiō"], ["05081",402,"errō"],
    ["05082",832,"error"], ["05092",1,"et ... et"], ["05095",67,"etiam"], ["05112",26,"ex"], ["05130",394,"excipiō"], ["05141",519,"exemplum"],
    ["05142",597,"exeō"], ["05143",576,"exerceō"], ["05147",267,"exercitus"], ["05149",500,"exigō"], ["05154",613,"exīstimō"], ["05167",713,"experior"],
    ["05189",794,"exsilium"], ["05192",442,"exspectō"], ["05212",385,"extrēmus"], ["06003",966,"fābula"], ["06007",479,"faciēs"], ["06009",451,"facilis"],
    ["06011",646,"facinus"], ["06012",32,"faciō"], ["06015",611,"factum"], ["06020",503,"fallō"], ["06022",633,"falsus"], ["06024",278,"fāma"],
    ["06025",828,"famēs"], ["06026",943,"familia"], ["06035",689,"fateor"], ["06037",157,"fātum"], ["06043",511,"fax"], ["06046",994,"fēlīciter"],
    ["06047",309,"fēlīx"], ["06048",501,"fēmina"], ["06052",907,"fere"], ["06056",45,"ferō"], ["06062",231,"ferrum"], ["06064",222,"ferus"],
    ["06067",625,"fessus"], ["06073",979,"fidēlis"], ["06074",184,"fidēs"], ["06082",909,"fīlia"], ["06088",721,"fingō"], ["06090",236,"finis"],
    ["06092",146,"fīō"], ["06103",298,"flamma"], ["06107",457,"fleō"], ["06111",818,"flōs"], ["06112",498,"fluctus"], ["06113",283,"flūmen"],
    ["06114",772,"fluō"], ["06121",922,"foedus"], ["06123",706,"fōns"], ["06124",739,"for"], ["06126",985,"fore"], ["06129",422,"fōrma"],
    ["06133",993,"fors"], ["06135",833,"forsitan"], ["06137",579,"forte"], ["06138",286,"fortis"], ["06142",138,"fortūna"], ["06144",811,"forum"],
    ["06150",345,"frangō"], ["06151",225,"frāter"], ["06156",918,"frequēns"], ["06162",559,"frōns"], ["06164",927,"frūctus"], ["06167",936,"frūmentum"],
    ["06168",923,"fruor"], ["06169",694,"frūstrā"], ["06171",364,"fuga"], ["06172",177,"fugiō"], ["06174",957,"fugō"], ["06185",523,"fundō"],
    ["06190",524,"fūnus"], ["06194",466,"furor"], ["07002",407,"gaudeō"], ["07003",727,"gaudium"], ["07019",194,"gēns"], ["07021",170,"genus"],
    ["07022",237,"gerō"], ["07025",667,"gīgnō"], ["07029",862,"gladius"], ["07032",360,"glōria"], ["07039",577,"gradus"], ["07046",380,"grātia"],
    ["07052",434,"grātus"], ["07054",140,"gravis"], ["08002",39,"habeō"], ["08012",226,"haud"], ["08029",7,"hic"], ["08031",803,"hiems"],
    ["08036",981,"hodiē"], ["08039",88,"homō"], ["08041",580,"honestus"], ["08042",290,"honor"], ["08046",664,"hōra"], ["08051",887,"hortor"],
    ["08053",873,"hospes"], ["08059",93,"hostis"], ["08060",368,"hūc"], ["08063",355,"hūmānus"], ["08066",740,"humus"], ["09001",228,"iaceō"],
    ["09002",899,"iaciō"], ["09007",34,"iam"], ["09012",619,"ibi"], ["09015",819,"īctus"], ["09016",59,"īdem"], ["09018",679,"ideō"],
    ["09022",313,"igitur"], ["09026",151,"ignis"], ["09034",8,"ille"], ["09036",396,"illīc"], ["09039",955,"illūc"], ["09044",754,"imāgō"],
    ["09074",723,"imperātor"], ["09081",200,"imperium"], ["09083",602,"imperō"], ["09086",421,"impetus"], ["09089",671,"impleō"], ["09093",437,"impōnō"],
    ["09107",5,"in"], ["09123",871,"incidō"], ["09125",411,"incipiō"], ["09150",328,"inde"], ["09155",980,"indicō"], ["09185",742,"īnferō"],
    ["09186",428,"īnferus"], ["09207",387,"ingenium"], ["09208",202,"ingēns"], ["09209",592,"ingrātus"], ["09210",885,"ingredior"], ["09215",952,"inimīcus"],
    ["09218",865,"initium"], ["09219",381,"iniūria"], ["09227",163,"inquam"], ["09255",931,"īnstituō"], ["09261",908,"īnsula"], ["09265",815,"integer"],
    ["09266",512,"intellegō"], ["09267",895,"intendō"], ["09271",64,"inter"], ["09278",699,"interficiō"], ["09281",693,"interim"], ["09292",953,"interrogō"],
    ["09294",760,"intersum"], ["09299",704,"intrā"], ["09300",766,"intrō"], ["09310",316,"inveniō"], ["09318",707,"invidia"], ["09326",22,"ipse"],
    ["09328",187,"īra"], ["09329",809,"īrāscor"], ["09336",13,"is"], ["09337",81,"iste"], ["09339",120,"ita vērō"], ["09340",208,"itaque"],
    ["09341",932,"item"], ["09342",230,"iter"], ["09344",758,"iterum"], ["09345",84,"iubeō"], ["09347",839,"iūdex"], ["09349",749,"iūdicium"],
    ["09350",565,"iūdicō"], ["09354",335,"iugum"], ["09356",513,"iungō"], ["09359",896,"iūrō"], ["09360",314,"iūs"], ["09366",770,"iūstus"],
    ["09371",277,"iuvenis"], ["09374",390,"iuvō"], ["12003",201,"labor"], ["12006",900,"labōrō"], ["12013",354,"lacrima"], ["12019",783,"laedō"],
    ["12022",262,"laetus"], ["12030",840,"lapis"], ["12038",695,"lateō"], ["12045",382,"latus"], ["12046",824,"lātus"], ["12047",435,"laudō"],
    ["12050",444,"laus"], ["12057",464,"lēgātus"], ["12058",370,"legiō"], ["12061",419,"legō"], ["12069",220,"levis"], ["12071",264,"lēx"],
    ["12075",901,"liber"], ["12076",229,"līber"], ["12081",495,"lībertās"], ["12084",729,"libet"], ["12085",761,"libīdō"], ["12089",175,"licet"],
    ["12090",778,"licet"], ["12096",516,"līmen"], ["12100",732,"lingua"], ["12104",710,"littera"], ["12106",245,"lītus"], ["12112",62,"locus"],
    ["12114",400,"longē"], ["12118",142,"longus"], ["12119",310,"loquor"], ["12133",375,"lūmen"], ["12134",902,"lūna"], ["12140",299,"lūx"],
    ["13010",669,"maestus"], ["13011",90,"magis"], ["13012",933,"magister"], ["13016",672,"māgnitūdō"], ["13018",25,"māgnus"], ["13020",764,"māiōrēs"],
    ["13022",603,"male"], ["13025",598,"mālō"], ["13027",227,"malus"], ["13033",357,"maneō"], ["13039",48,"manus"], ["13040",125,"mare"],
    ["13043",654,"marītus"], ["13046",127,"māter"], ["13047",857,"māteria"], ["13071",162,"medius"], ["13076",481,"membrum"], ["13078",670,"meminī"],
    ["13081",627,"memoria"], ["13086",173,"mēns"], ["13087",747,"mēnsa"], ["13098",852,"mereō"], ["13110",429,"metuō"], ["13111",215,"metus"],
    ["13112",41,"meus"], ["13118",161,"mīles"], ["13124",247,"mīlle"], ["13141",504,"mīror"], ["13143",425,"misceō"], ["13145",137,"miser"],
    ["13155",114,"mittō"], ["13164",152,"modo"], ["13166",195,"modus"], ["13169",593,"moenia"], ["13174",356,"mollis"], ["13176",711,"moneō"],
    ["13177",242,"mōns"], ["13181",399,"mora"], ["13182",658,"morbus"], ["13185",253,"morior"], ["13186",581,"moror"], ["13187",95,"mors"],
    ["13188",950,"mortālis"], ["13190",181,"mōs"], ["13193",192,"moveō"], ["13194",469,"mox"], ["13197",961,"mulier"], ["13199",733,"multitūdō"],
    ["13203",43,"multus"], ["13204",350,"mundus"], ["13205",997,"mundus"], ["13209",276,"mūnus"], ["13211",508,"mūrus"], ["13216",315,"mūtō"],
    ["14001",61,"nam"], ["14005",910,"nārrō"], ["14006",266,"nāscor"], ["14011",180,"nātūra"], ["14013",211,"nātus"], ["14025",353,"navis"],
    ["14026",47,"nē"], ["14029",19,"nec"], ["14034",773,"necesse"], ["14036",911,"necessitās"], ["14041",541,"nefās"], ["14047",294,"negō"],
    ["14050",846,"negōtium"], ["14051",179,"nēmō"], ["14052",461,"nemus"], ["14056",72,"neque"], ["14061",525,"nesciō"], ["14068",634,"niger"],
    ["14069",55,"nihil"], ["14074",841,"nimis"], ["14076",502,"nimius"], ["14077",100,"nisi"], ["14082",455,"nōbilis"], ["14085",509,"noceō"],
    ["14090",458,"nōlō"], ["14091",135,"nōmen"], ["14095",6,"nōn"], ["14100",436,"nōndum"], ["14107",51,"nōs"], ["14109",347,"nōscō"],
    ["14110",52,"noster"], ["14113",477,"nōtus"], ["14118",139,"novus"], ["14119",119,"nox"], ["14126",545,"nūdus"], ["14128",49,"nūllus"],
    ["14129",924,"num"], ["14130",452,"nūmen"], ["14133",338,"numerus"], ["14135",251,"numquam"], ["14136",50,"nunc"], ["14139",919,"nūntius"],
    ["15002",449,"ob"], ["15046",801,"occīdō"], ["15050",472,"occupō"], ["15051",677,"occurrō"], ["15063",206,"oculus"], ["15064",790,"ōdī"],
    ["15066",522,"odium"], ["15071",812,"offerō"], ["15072",607,"officium"], ["15073",574,"ōlim"], ["15077",18,"omnis"], ["15079",842,"onus"],
    ["15081",843,"opera"], ["15090",806,"oportet"], ["15093",635,"oppidum"], ["15101",318,"ops"], ["15106",417,"optō"], ["15109",332,"opus"],
    ["15113",736,"ōrātiō"], ["15117",322,"orbis"], ["15123",416,"ōrdō"], ["15127",642,"orior"], ["15131",755,"ōrō"], ["15133",147,"ōs"],
    ["15138",371,"ostendō"], ["15143",715,"ōtium"], ["16006",944,"paene"], ["16026",281,"pār"], ["16028",412,"parcō"], ["16029",190,"parēns"],
    ["16031",847,"pāreō"], ["16033",829,"pariō"], ["16035",160,"parō"], ["16038",65,"pars"], ["16046",204,"parum"], ["16049",143,"parvus"],
    ["16059",550,"pateō"], ["16060",71,"pater"], ["16066",185,"patior"], ["16068",342,"patria"], ["16076",858,"paucī"], ["16080",872,"paulō"],
    ["16083",844,"pauper"], ["16088",388,"pāx"], ["16090",792,"peccō"], ["16091",183,"pectus"], ["16095",530,"pecūnia"], ["16097",566,"pecus"],
    ["16103",563,"pellō"], ["16105",988,"pendō"], ["16117",30,"per"], ["16133",488,"perdō"], ["16138",268,"pereō"], ["16152",821,"pergō"],
    ["16156",265,"perīculum"], ["16165",702,"permittō"], ["16177",891,"perpetuus"], ["16190",866,"pertineō"], ["16194",409,"perveniō"], ["16196",199,"pēs"],
    ["16203",83,"petō"], ["16209",767,"pietās"], ["16223",748,"pius"], ["16224",287,"placeō"], ["16232",649,"plēbs"], ["16233",459,"plēnus"],
    ["16235",974,"plērumque"], ["16236",968,"plērus-"], ["16249",223,"poena"], ["16251",913,"poēta"], ["16262",636,"pondus"], ["16263",102,"pōnō"],
    ["16266",630,"pontus"], ["16270",122,"populus"], ["16274",759,"porta"], ["16278",853,"portō"], ["16281",487,"pōscō"], ["16285",23,"possum"],
    ["16286",164,"post"], ["16287",964,"posteā"], ["16292",877,"posterus"], ["16295",384,"postquam"], ["16302",567,"potēns"], ["16304",737,"potestās"],
    ["16307",947,"potis"], ["16312",584,"praebeō"], ["16315",825,"praeceptum"], ["16316",945,"praecipiō"], ["16322",626,"praeda"], ["16335",680,"praemium"],
    ["16342",822,"praesēns"], ["16347",582,"praesidium"], ["16348",423,"praestō"], ["16351",756,"praeter"], ["16352",681,"praetereā"], ["16359",878,"praetor"],
    ["16369",492,"precor"], ["16371",240,"premō"], ["16373",629,"pretium"], ["16374",520,"prex"], ["16380",252,"prīmum"], ["16381",91,"prīmus"],
    ["16382",317,"prīnceps"], ["16383",948,"prīncipium"], ["16384",526,"prior"], ["16387",484,"prius"], ["16390",882,"prīvātus"], ["16391",128,"prō"],
    ["16395",784,"probō"], ["16397",746,"prōcēdō"], ["16403",397,"procul"], ["16412",929,"prōdō"], ["16414",348,"proelium"], ["16419",835,"proficīscor"],
    ["16430",604,"prohibeō"], ["16437",720,"prōmittō"], ["16447",189,"prope"], ["16449",537,"properō"], ["16451",930,"prōpōnō"], ["16455",854,"proprius"],
    ["16456",560,"propter"], ["16467",373,"prōsum"], ["16469",903,"prōtinus"], ["16474",620,"prōvincia"], ["16485",517,"pūblicus"], ["16491",616,"pudor"],
    ["16492",233,"puella"], ["16493",191,"puer"], ["16497",650,"pūgna"], ["16499",708,"pugnō"], ["16501",569,"pulcher"], ["16516",166,"putō"],
    ["17001",336,"quā"], ["17011",113,"quaerō"], ["17018",263,"quālis"], ["17021",29,"quam"], ["17026",644,"quamquam"], ["17027",489,"quamvīs"],
    ["17028",621,"quandō"], ["17030",557,"quantum"], ["17031",311,"quantus"], ["17034",786,"quārē"], ["17036",938,"quasi"], ["17042",867,"quattuor"],
    ["17045",531,"quemadmodum"], ["17050",518,"queror"], ["17051",3,"quī"], ["17052",132,"quia"], ["17054",284,"quīcumque"], ["17058",126,"quīdam"],
    ["17059",136,"quidem"], ["17063",969,"quiēscō"], ["17065",456,"quīn"], ["17079",499,"quīppe"], ["17080",212,"quis"], ["17082",280,"quisquam"],
    ["17083",197,"quisque"], ["17084",129,"quisquis"], ["17086",305,"quō"], ["17093",831,"quōmodo"], ["17094",542,"quondam"], ["17095",510,"quoniam"],
    ["17096",76,"quoque"], ["17100",970,"quotiēns"], ["18006",273,"rapiō"], ["18009",752,"rārus"], ["18010",256,"ratiō"], ["18017",826,"recēdō"],
    ["18018",781,"recēns"], ["18022",319,"recipiō"], ["18030",823,"rēctus"], ["18033",174,"reddō"], ["18034",301,"redeō"], ["18042",171,"referō"],
    ["18048",585,"regiō"], ["18049",561,"rēgius"], ["18051",121,"rēgnum"], ["18052",554,"regō"], ["18060",144,"relinquō"], ["18062",788,"reliquus"],
    ["18079",774,"reor"], ["18085",765,"reperiō"], ["18086",651,"repetō"], ["18098",38,"rēs"], ["18104",722,"respicio"], ["18105",535,"respondeō"],
    ["18116",647,"retineō"], ["18119",888,"reus"], ["18122",995,"revertō"], ["18126",813,"revocō"], ["18127",60,"rēx"], ["18129",874,"rīdeō"],
    ["18133",662,"rīpa"], ["18142",551,"rogō"], ["18157",480,"rumpō"], ["18162",440,"rūrsus"], ["18163",879,"rūs"], ["19003",398,"sacer"],
    ["19004",939,"sacerdōs"], ["19009",776,"saeculum"], ["19010",145,"saepe"], ["19013",244,"saevus"], ["19023",549,"salūs"], ["19030",659,"sānctus"],
    ["19034",214,"sanguis"], ["19036",946,"sānus"], ["19037",453,"sapiēns"], ["19038",797,"sapientia"], ["19043",341,"satis"], ["19046",306,"saxum"],
    ["19055",154,"scelus"], ["19060",971,"scientia"], ["19061",889,"scīlicet"], ["19063",172,"sciō"], ["19068",568,"scrībō"], ["19084",836,"secundus"],
    ["19086",697,"sēcūrus"], ["19089",20,"sed"], ["19091",506,"sedeō"], ["19092",403,"sēdēs"], ["19100",789,"semel"], ["19106",149,"semper"],
    ["19109",329,"senātus"], ["19113",558,"senex"], ["19117",793,"sēnsus"], ["19118",586,"sententia"], ["19119",302,"sentiō"], ["19130",949,"sepulcrum"],
    ["19131",108,"sequor"], ["19135",575,"sermō"], ["19143",883,"serviō"], ["19146",289,"servō"], ["19147",496,"servus"], ["19153",343,"seu"],
    ["19160",16,"sī"], ["19161",79,"sīc"], ["19164",791,"sīcut"], ["19166",359,"sīdus"], ["19172",261,"sīgnum"], ["19175",234,"silva"],
    ["19177",414,"similis"], ["19179",274,"simul"], ["19187",104,"sine"], ["19191",507,"singulī"], ["19195",717,"sinō"], ["19196",478,"sinus"],
    ["19203",362,"sive"], ["19209",372,"socius"], ["19211",320,"sōl"], ["19213",246,"soleō"], ["19220",897,"sōlum"], ["19222",176,"sōlus"],
    ["19223",325,"solvō"], ["19225",438,"somnus"], ["19227",583,"sonō"], ["19232",497,"soror"], ["19233",639,"sors"], ["19236",532,"spargō"],
    ["19237",426,"spatium"], ["19238",599,"speciēs"], ["19241",473,"spectō"], ["19247",648,"spērō"], ["19248",232,"spēs"], ["19250",703,"spīritus"],
    ["19266",798,"statim"], ["19270",678,"statuō"], ["19273",934,"stella"], ["19283",168,"stō"], ["19291",989,"studeō"], ["19293",450,"studium"],
    ["19302",118,"sub"], ["19306",538,"subeō"], ["19311",848,"subitō"], ["19338",17,"suī"], ["19340",2,"sum"], ["19343",454,"sūmō"],
    ["19346",401,"super"], ["19348",656,"superbus"], ["19351",714,"superī"], ["19354",668,"superō"], ["19355",623,"supersum"], ["19356",99,"superus"],
    ["19364",683,"supplicium"], ["19366",588,"suprā"], ["19369",570,"surgō"], ["19373",937,"suscipiō"], ["19382",762,"sustineō"], ["19383",27,"suus"],
    ["20010",369,"taceō"], ["20016",203,"tālis"], ["20017",96,"tam"], ["20019",58,"tamen"], ["20021",363,"tamquam"], ["20022",427,"tandem"],
    ["20023",534,"tangō"], ["20024",216,"tantum"], ["20026",105,"tantus"], ["20028",738,"tardus"], ["20031",386,"tēctum"], ["20033",376,"tegō"],
    ["20034",337,"tellus"], ["20035",255,"tēlum"], ["20043",753,"tempestās"], ["20045",485,"templum"], ["20046",430,"temptō"], ["20047",89,"tempus"],
    ["20048",529,"tendō"], ["20049",775,"tenebrae"], ["20051",106,"teneō"], ["20052",490,"tener"], ["20057",474,"tergum"], ["20061",70,"terra"],
    ["20063",705,"terreō"], ["20070",682,"tertius"], ["20073",741,"testis"], ["20082",153,"timeō"], ["20084",536,"timor"], ["20092",293,"tollō"],
    ["20099",259,"tot"], ["20103",78,"tōtus"], ["20106",297,"trādō"], ["20111",213,"trahō"], ["20118",431,"trānseō"], ["20140",533,"trēs"],
    ["20143",807,"tribūnus"], ["20159",275,"trīstis"], ["20169",9,"tū"], ["20173",56,"tum"], ["20182",323,"turba"], ["20184",868,"turbō"],
    ["20187",377,"turpis"], ["20192",365,"tūtus"], ["20193",44,"tuus"], ["21003",92,"ubi"], ["21008",178,"ūllus"], ["21010",432,"ultimus"],
    ["21012",600,"ultrā"], ["21017",257,"umbra"], ["21020",482,"umquam"], ["21023",207,"unda"], ["21024",300,"unde"], ["21031",686,"undique"],
    ["21037",53,"ūnus"], ["21039",82,"urbs"], ["21043",527,"ūsque"], ["21045",446,"ūsus"], ["21046",15,"ut"], ["21050",243,"uterque"],
    ["21052",850,"ūtilis"], ["21055",330,"ūtor"], ["21060",827,"utrum"], ["21062",552,"uxor"], ["22001",724,"vacō"], ["22002",673,"vacuus"],
    ["22009",674,"vagus"], ["22012",539,"valeō"], ["22015",816,"validus"], ["22020",856,"vanus"], ["22022",631,"varius"], ["22026",684,"vātēs"],
    ["22032",632,"vehō"], ["22033",141,"vel"], ["22037",447,"velut"], ["22046",63,"veniō"], ["22050",269,"ventus"], ["22058",188,"verbum"],
    ["22059",983,"vērē"], ["22060",884,"vereor"], ["22063",280,"vērō"], ["22069",288,"vertō"], ["22072",410,"vērus"], ["22075",282,"vester"],
    ["22077",716,"vestīgium"], ["22081",413,"vestis"], ["22083",665,"vetō"], ["22084",295,"vetus"], ["22089",196,"via"], ["22095",940,"vīcīnus"],
    ["22098",340,"victor"], ["22099",750,"victōria"], ["22103",31,"videō"], ["22117",101,"vincō"], ["22118",594,"vinculum"], ["22121",640,"vīnum"],
    ["22125",85,"vir"], ["22129",418,"virgō"], ["22132",111,"virtūs"], ["22133",115,"vīs"], ["22138",87,"vīta"], ["22140",326,"vitium"],
    ["22141",881,"vītō"], ["22143",156,"vīvō"], ["22145",352,"vix"], ["22150",158,"vocō"], ["22152",66,"volō"], ["22154",977,"volucer"],
    ["22155",976,"volucris"], ["22158",859,"voluntās"], ["22159",378,"voluptās"], ["22164",130,"vōs"], ["22166",334,"vōtum"], ["22168",169,"vōx"],
    ["22171",991,"vulgō"], ["22172",675,"vulgus"], ["22174",327,"vulnus"], ["22176",209,"vultus"]
];

function prepareVocabData() {
    const plain = text => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const problems = [];

    for (let i = vocabDataLSA.length - 1; i >= 0; i--) {
        const word = vocabDataLSA[i];
        if (!word || !Array.isArray(word.latin) || !word.latin[0]) vocabDataLSA.splice(i, 1);
    }

    const byIndex = new Map();
    vocabDataLSA.forEach(word => {
        if (!Array.isArray(word.course)) word.course = [];
        if (byIndex.has(word.index)) problems.push(`Duplicate index ${word.index}: "${word.latin[0]}" and "${byIndex.get(word.index).latin[0]}"`);
        else byIndex.set(word.index, word);
        if (!Array.isArray(word.english) || !word.english.length) problems.push(`No English meaning: "${word.latin[0]}" (index ${word.index})`);
    });

    DCC_RANKS.forEach(([index, rank, headword]) => {
        const word = byIndex.get(index);
        if (!word || word.course.some(tag => tag === "DCC" || tag.indexOf("DCC - ") === 0)) return;
        if (plain(word.latin[0]) !== plain(headword)) {
            problems.push(`DCC rank ${rank} not applied: index ${index} is now "${word.latin[0]}" but was "${headword}"`);
            return;
        }
        word.course.push("DCC - " + rank);
    });

    if (problems.length) console.warn(`Vocabulary data: ${problems.length} problem(s) to check\n` + problems.join("\n"));
}
prepareVocabData();

loadVocab();
