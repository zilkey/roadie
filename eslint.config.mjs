// Lint guardrails for the UI kit (src/components/ui). `npm run lint` is the typecheck plus these rules; they only restrict
// patterns the kit replaced, so there is no general style config here. The parser is Babel's because typescript-eslint
// needs the TypeScript compiler API, which TypeScript 7 no longer ships.
import babel from "@babel/eslint-parser";

const asked = "Use useUndo (an Undo toast) for things that stay inside Roadie, ConfirmDialog for things that leave it, a Dialog for typing a value. One deliberate exception: unsubscribing a fan (FanList, the Email list) asks first with a ConfirmDialog, as well as keeping its Undo, because fans are the band's most valuable data. Don't turn it back into undo-only.";
const noTable = "Use DataTable (comparative rows) or Grid (bulk editing), not a raw <table>.";
const noH1 = "Use PageHeader (or PageTitle in ui/core) for a page title, not a raw <h1>.";

// Form controls: one size, in the kit (src/components/ui/Fields.tsx + globals.css). Raw controls are how oversized dropdowns and inputs kept coming back.
const useFields = "Use NativeSelect, TextInput, TextArea (or Select for a typed list) from @/components/ui: they carry the one control size. Only checkbox, radio, file, hidden, range and color inputs are raw.";
const TEXT_LIKE = "(checkbox|radio|file|hidden|range|color|submit|button)";
const KIT_CONTROLS = "/^(select|textarea|NativeSelect|TextInput|TextArea|Select|Button)$/";
const formRules = [
  { selector: "JSXOpeningElement[name.name=/^(select|textarea)$/]", message: `No raw <select> or <textarea>. ${useFields}` },
  { selector: `JSXOpeningElement[name.name='input']:not(:has(JSXAttribute[name.name='type'][value.type!='Literal'])):not(:has(JSXAttribute[name.name='type'][value.value=/^${TEXT_LIKE}$/]))`, message: `No raw text <input>. ${useFields}` },
  { selector: `JSXOpeningElement[name.name=${KIT_CONTROLS}] JSXAttribute[name.name='style'] Property[key.name=/^(width|height|minHeight|maxHeight|padding|paddingTop|paddingBottom|fontSize|lineHeight)$/]`, message: "Never size a form control with an inline style. Width: pass fill, measure, or a w-* class; height, padding and text size are the kit's." },
  { selector: "JSXOpeningElement[name.name=/^(button|a)$/]:has(JSXAttribute[name.name='className'][value.value=/(^| )btn( |$)/]) JSXAttribute[name.name='style'] Property[key.name=/^(height|minHeight|padding|paddingTop|paddingBottom|fontSize)$/]", message: "Never size a .btn with an inline style: the kit's buttons are one height (size=\"sm\" for a dense table)." },
  { selector: "JSXOpeningElement[name.name=/^(NativeSelect|TextInput|Select)$/]:not(:has(JSXAttribute[name.name='bare'])) > JSXAttribute[name.name='className'] Literal[value=/(^|\\s)!?(h-|min-h-|max-h-|py-|pt-|pb-|p-[0-9]|text-(lg|xl|2xl|3xl)|w-full)/]", message: "Don't resize a control with classes (h-*, py-*, text-lg, w-full). The kit sets its height and text size; use the fill prop for a full-width control." },
];
const baseSyntax = [
  { selector: "CallExpression[callee.name=/^(confirm|prompt|alert)$/]", message: `No confirm(), prompt() or alert(). ${asked}` },
  { selector: "CallExpression[callee.type='MemberExpression'][callee.object.name=/^(window|globalThis)$/][callee.property.name=/^(confirm|prompt|alert)$/]", message: `No window.confirm(), prompt() or alert(). ${asked}` },
];
const restrictedSyntax = (...extra) => ["error", ...baseSyntax, ...formRules, ...extra];
// The kit builds the controls, so it may use the raw elements.
const kitSyntax = (...extra) => ["error", ...baseSyntax, ...extra];
const TABLE = { selector: "JSXOpeningElement[name.name='table']", message: noTable };
const H1 = { selector: "JSXOpeningElement[name.name='h1']", message: noH1 };

// Existing "eslint-disable" comments name rules from plugins this config does not load; stub them so ESLint does not report them.
const noop = { create: () => ({}) };
const stub = (...names) => ({ rules: Object.fromEntries(names.map((n) => [n, noop])) });
const stubs = { "@typescript-eslint": stub("no-explicit-any", "no-unused-vars"), "react-hooks": stub("exhaustive-deps"), "@next/next": stub("no-img-element") };

export default [
  { linterOptions: { reportUnusedDisableDirectives: "off" } },
  { ignores: [".next/**", "node_modules/**", "test-output/**", "tests/**", "scripts/**", "mcp/**", "public/**", "**/*.d.ts"] },
  {
    files: ["src/**/*.ts"],
    languageOptions: { parser: babel, parserOptions: { requireConfigFile: false, babelOptions: { presets: ["@babel/preset-typescript"] } } },
  },
  {
    files: ["src/**/*.tsx"],
    languageOptions: { parser: babel, parserOptions: { requireConfigFile: false, babelOptions: { presets: ["@babel/preset-typescript", "@babel/preset-react"] } } },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: stubs,
    rules: {
      "no-restricted-syntax": restrictedSyntax(TABLE, H1),
    },
  },
  // The kit itself, the spreadsheet Grid, and pages that are not app pages (the public site and fan pages, the sign-in and landing
  // pages, print and PDF views, the shared stage-plot link) may use a raw <table> / <h1>.
  {
    files: ["src/components/ui/**"],
    rules: { "no-restricted-syntax": kitSyntax() },
  },
  {
    files: ["src/components/sheet/**"],
    rules: { "no-restricted-syntax": restrictedSyntax() },
  },
  // Standalone pages that are not app pages (no shell, no breadcrumbs): their own <h1> is right. A raw <table> is still restricted there.
  {
    files: [
      "src/app/(signed-in)/signin/**", "src/app/(signed-in)/no-band/**", "src/app/(signed-in)/not-invited/**", "src/app/(signed-in)/start-band/**",
      "src/app/(signed-in)/(app)/artists/page.tsx", "src/app/ask/**", "src/app/connect/**", "src/components/ArtistGate.tsx", "src/components/WelcomeEmpty.tsx",
      "src/components/welcome/Onboarding.tsx", "src/components/review/YearReview.tsx",
      "src/components/booking/DetailCards.tsx", // the older Booking header, until its last pages move to PageHeader
    ],
    rules: { "no-restricted-syntax": restrictedSyntax(TABLE) },
  },
  {
    files: [
      "src/app/(site)/**", "src/app/f/**", "src/app/plot/**", "src/app/(signed-out)/**", "src/app/signin/**", "src/app/print/**",
      "src/components/print/**", "src/components/sites/**", "src/components/landing/**",
    ],
    rules: { "no-restricted-syntax": restrictedSyntax() },
  },
  // Tables still to move to DataTable. Each is an editable form grid (inputs in cells), a fixed-shape report, or a matrix that
  // DataTable does not fit yet; the rule stays on everywhere else so no new raw <table> appears. Shrink this list, never grow it.
  {
    files: [
      "src/app/**/admin/history/page.tsx",             // Settings > Activity log: three fixed columns
      "src/app/**/dev/ui/page.tsx",                    // the kit page shows a deliberately raw table
      "src/app/**/releases/**/tracks/**/page.tsx", // track credits: editable cells
      "src/components/CustomFieldsEditor.tsx", "src/components/booking/VenueTypesEditor.tsx", // editable rows
      "src/components/music/DocText.tsx",                                              // chord chart layout
      "src/components/shows/PitchAvailability.tsx",                                    // date x person availability matrix
      "src/components/shows/ShowTables.tsx",                                           // show lists with totals and a grouped footer
      "src/components/stagePlots/ChannelPanels.tsx",                                   // input list: editable cells
      "src/components/tours/TourMoney.tsx", "src/components/tours/TourSheet.tsx",       // tour money and the tour's printable sheet
    ],
    rules: { "no-restricted-syntax": restrictedSyntax(H1) },
  },
  // booking/common.tsx is helpers and form parts: it must not import or re-export the kit's page parts (TabBar, PageHeader, ...).
  {
    files: ["src/components/booking/common.tsx"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "@/components/ui", importNames: ["TabBar", "Tabs", "useTabParam", "PageHeader", "Breadcrumbs", "SectionNav", "DataTable"], message: "common.tsx holds helpers and form parts only: pages import TabBar, PageHeader and the rest from @/components/ui themselves, never through common.tsx." }],
        patterns: [{ group: ["@/components/ui/TabBar", "@/components/ui/PageHeader", "@/components/ui/Breadcrumbs", "@/components/ui/SectionNav", "@/components/ui/DataTable"], message: "Import page-level kit parts from @/components/ui in the page, not through common.tsx." }],
      }],
    },
  },
];
