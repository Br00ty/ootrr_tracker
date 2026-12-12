import { Fragment, jsx, jsxs } from "longshot/ui/jsx-runtime";
import {
  Box,
  ChoiceBase,
  Icon,
  KeybindBase,
  Pressable,
  Scroll,
  SliderBase,
  TabsBase,
  Text,
  TextInputBase,
  settingSpec,
  styles,
  memo,
  useEffect,
  useRef,
  useSetting,
  useState
} from "longshot/ui";
const INPUT = {
  flexDirection: "row",
  alignItems: "center",
  size: { width: "100%" },
  minSize: { width: 0, height: "$row" },
  color: "$ink",
  disabled: { opacity: 0.45 }
};
const WELL = {
  ...INPUT,
  background: "$surfaceSunken",
  border: 2,
  borderColor: "$border",
  borderRadius: "$radius",
  hover: { borderColor: "$focus" },
  focus: { borderColor: "$focus" }
};
const s = styles({
  row: { flexDirection: "row", alignItems: "center", gap: "$space.3" },
  column: { flexDirection: "column", gap: "$space.3" },
  stack: { position: "relative" },
  builtin: { flexDirection: "column", gap: "$space.3", background: "$surface", borderRadius: "$radius" },
  over: { position: "absolute", inset: 0 },
  grow: { flexGrow: 1 },
  divider: { size: { height: 2 }, alignSelf: "stretch", background: "$border", margin: { bottom: "$space.1" } },
  dividerAcross: {
    size: { width: 2 },
    alignSelf: "stretch",
    background: "$border",
    margin: { left: "$space.1", right: "$space.1" }
  },
  card: {
    flexDirection: "column",
    gap: "$space.3",
    padding: "$space.4",
    background: "$surfaceRaised",
    borderRadius: "$radius",
    boxShadow: { x: 0, y: 4, blur: 12, spread: 0, color: "$shadow" }
  },
  // (a card over the live game, as the Insert menu's: partly clear, the launcher's corners; compact: clearer)
  cardOver: {
    padding: "$space.5",
    background: "$card",
    borderRadius: "$radius.card",
    boxShadow: { x: 0, y: 6, blur: 24, spread: 0, color: "$shade" }
  },
  cardOverCompact: { background: "$cardCompact" },
  // (more room above a heading than under it, no rule (the rows' spacing parts them); its title starts where the rows'
  //  labels do: a row's 12 px padding and 2 px edge)
  section: { flexDirection: "column", gap: "$space.2", margin: { top: "$space.6" } },
  sectionTitle: {
    color: "$accent",
    fontSize: "$text.small",
    fontWeight: "bold",
    letterSpacing: 1.5,
    padding: { left: 14, bottom: "$space.1" }
  },
  // (a collapsible section's title row: its title, its chevron floated to the row's end, both in the row's middle; lit
  //  as every row with the keys and the pad, its fill alone under the pointer)
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "spaceBetween",
    border: 2,
    borderColor: "transparent",
    borderRadius: "$radius",
    minSize: { height: 40 },
    padding: { right: 12 },
    hover: { background: "$hover" },
    focus: { background: "$hover" }
  },
  sectionTitleIn: { padding: { left: 12, bottom: 0 }, flexGrow: 1 },
  // (what a section holds, said on its title row: seen while it is shut)
  sectionValue: { color: "$muted", fontSize: "$text.small", flexShrink: 1, minSize: { width: 0 }, margin: { right: "$space.3" } },
  sectionChevron: { color: "$muted", fontSize: "$icon", flexShrink: 0, transition: { rotate: { duration: 0.18, easing: "ease-out" } } },
  sectionChevronShut: { rotate: -90 },
  // (its rows: down, at their own height inside the part that eases open and shut)
  sectionRows: { flexDirection: "column", gap: "$space.1", flexShrink: 0 },
  // (a page: the room it is given whole, down; its body as tall as the room left and no taller, so it scrolls)
  page: { flexDirection: "column", size: { width: "100%", height: "100%" } },
  pageFill: { flexGrow: 1, flexDirection: "column", size: { width: "100%" }, minSize: { height: 0 } },
  // (its rows down, their room at the top inside the scroll (the first row clear of the header when scrolled to the
  //  top, the rows scrolling up under it after); a hosted page's room already ends at the controller bar's top)
  pageRows: {
    flexDirection: "column",
    gap: "$space.1",
    padding: { left: "$space.4", right: "$space.4", top: 24, bottom: "$space.4" }
  },
  // (a link to a page: its Field supplies the background unless the link stands alone)
  link: {
    flexDirection: "row",
    alignItems: "center",
    gap: "$space.3",
    minSize: { height: "$row" },
    padding: { left: "$space.4", right: 16 },
    background: "$surfaceSunken",
    border: 2,
    borderColor: "$border",
    borderRadius: "$radius",
    color: "$ink",
    hover: { background: "$hover" },
    focus: { background: "$hover" },
    press: { background: "$hover" },
    disabled: { opacity: 0.45 }
  },
  linkInRow: { padding: { left: 0, right: 18 }, background: "transparent", border: 0 },
  linkName: { flexGrow: 1, flexShrink: 1, minSize: { width: 0 } },
  linkValue: { color: "$muted", textWrapMode: "noWrap" },
  // (a sub-page's header: its Back button, aligned with the row edge, then its title, on one line)
  pageHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: "$space.5",
    margin: { bottom: "$space.2" }
  },
  pageBack: {
    alignItems: "center",
    justifyContent: "center",
    size: { width: 44, height: 44 },
    flexShrink: 0,
    background: "$surfaceSunken",
    border: 2,
    borderColor: "$border",
    borderRadius: "$radius",
    color: "$ink",
    hover: { background: "$hover" },
    focus: { background: "$hover" },
    press: { background: "$hover" }
  },
  pageTitle: { flexShrink: 1, minSize: { width: 0 }, color: "$inkBright", fontSize: "$text.large", fontWeight: "bold" },
  // (a page of Pages: as tall as the room left; one not shown: not laid out)
  pagesPage: { flexGrow: 1, flexDirection: "column", size: { width: "100%" }, minSize: { height: 0 } },
  gone: { display: "none" },
  // (plain text and a label with its value: from where the rows' labels start to where their controls end)
  note: { padding: { left: 14, right: 14 } },
  noteMuted: { color: "$muted" },
  noteDanger: { color: "$danger" },
  noteSmall: { fontSize: "$text.small" },
  fact: { flexDirection: "row", alignItems: "start", gap: "$space.4", padding: { left: 14, right: 14 } },
  factLabel: { size: { width: "34%" }, flexShrink: 0, color: "$muted" },
  factValue: { flexGrow: 1, flexShrink: 1, minSize: { width: 0 } },
  chevron: { color: "$muted", fontSize: "$icon", flexShrink: 0 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: "$radius.pill",
    background: "$surfaceSunken",
    padding: { left: "$space.2", right: "$space.2", top: "$space.1", bottom: "$space.1" }
  },
  badgeAccent: { background: "$accent", color: "$accentInk" },
  badgeDanger: { background: "$danger", color: "$inkBright" },
  badgeText: { fontSize: "$text.small", textWrapMode: "noWrap" },
  track: { size: { width: 240, height: 12 }, background: "$surfaceSunken", borderRadius: "$radius.pill", overflow: "clip" },
  fill: { size: { height: "100%" }, background: "$accent", borderRadius: "$radius.pill" },
  fillDanger: { background: "$danger" },
  fillWarn: { background: "$warn" },
  fillGood: { background: "$good" },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: "$space.2",
    minSize: { height: "$row" },
    padding: { left: "$space.5", right: "$space.5", top: "$space.2", bottom: "$space.2" },
    borderRadius: "$radius",
    background: "$surfaceRaised",
    border: 2,
    borderColor: "$border",
    color: "$ink",
    // (its edge lit by the game's one highlight, the focus's or the pointer's: hover and focus add a faint fill alone)
    hover: { background: "$hover" },
    focus: { background: "$hover" },
    press: { background: "$accent", color: "$accentInk" },
    disabled: { opacity: 0.45 }
  },
  // (secondary: a button across its room, its text at the start)
  buttonSecondary: {
    alignSelf: "stretch",
    justifyContent: "start",
    padding: { left: "$space.4", right: "$space.4" },
    background: "$surfaceSunken",
    borderColor: "$border",
    press: { background: "$hover", color: "$ink" }
  },
  // (ghost: no cell of its own until the focus or the pointer is on it)
  buttonGhost: { background: "transparent", borderColor: "transparent" },
  buttonRow: { alignSelf: "stretch", disabled: { opacity: 0.45 }, press: { background: "$hover" } },
  // (primary: an important action, the accent's fill)
  buttonPrimary: { background: "$accent", borderColor: "$accent", color: "$accentInk", hover: { background: "$accent" } },
  label: { textWrapMode: "noWrap" },
  // (a checkbox, the launcher's: a small rounded well, sand-edged under the pointer, sage (the theme's good colour)
  //  with a dark check when on)
  check: {
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "end",
    size: { width: 28, height: 28 },
    flexShrink: 0,
    borderRadius: "$radius.small",
    border: 2,
    borderColor: "$border",
    background: "$surfaceSunken",
    hover: { borderColor: "$muted", background: "$selected" },
    selected: { borderColor: "$good", background: "$good" },
    disabled: { opacity: 0.45 }
  },
  // (always there, shown when on: a change of the value restyles it, nothing created or removed)
  checkMark: { color: "$accentInk", fontSize: "$icon", opacity: 0, selected: { opacity: 1 } },
  well: WELL,
  choice: INPUT,
  choiceEnd: {
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    size: { width: "$row" },
    maxSize: { width: "25%" }
  },
  choiceMark: { color: "$sand", fontSize: "$icon" },
  choiceValue: { flexGrow: 1, flexShrink: 1, minSize: { width: 0 }, textWrapMode: "noWrap", textAlign: "center" },
  // (a Slider: its track from 24 px in to where its value's text starts, the text at its end; the fill its value's
  //  share of the track (the engine sizes it, as dragged), the thumb a disc on its end, over it on either side)
  slider: { ...INPUT, gap: "$space.5", padding: { left: 24, right: 24 } },
  sliderTrack: {
    flexGrow: 7,
    flexBasis: 0,
    flexDirection: "row",
    alignItems: "center",
    size: { height: 12 },
    background: "$border",
    borderRadius: 6
  },
  sliderFill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "end",
    flexShrink: 0,
    size: { height: "100%" },
    background: "$accent",
    borderRadius: 6
  },
  sliderThumbAt: { alignItems: "center", justifyContent: "center", flexShrink: 0, size: { width: 0, height: 0 } },
  sliderThumb: { flexShrink: 0, size: { width: 26, height: 26 }, borderRadius: 13, background: "$accent" },
  sliderValue: { flexShrink: 1, flexBasis: 128, maxSize: { width: "42%" }, minSize: { width: 0 }, textAlign: "end", textWrapMode: "noWrap" },
  // (a HelpLine: from where the rows' labels start, its label over its help)
  helpLine: { flexDirection: "column", gap: "$space.1", padding: { left: 14, right: 14 }, minSize: { height: "$row" } },
  helpLabel: { color: "$inkBright", fontWeight: "bold" },
  helpMuted: { color: "$muted", fontSize: "$text.small" },
  // (a multiline TextInput: three rows tall)
  wellTall: { ...WELL, minSize: { width: 0, height: 180 } },
  // (a Keybind: its key's name bold in the middle; while it waits for a key (selected), "Press a key" in the accent)
  keybind: { ...WELL, justifyContent: "center" },
  keyName: { fontWeight: "bold", textWrapMode: "noWrap", selected: { display: "none" } },
  keyWait: {
    display: "none",
    fontWeight: "bold",
    color: "$accent",
    textWrapMode: "noWrap",
    selected: { display: "flex" }
  },
  // (a row: its label and its control; in the keys' and the pad's mode the focus lights it whole (focusRow))
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: "$space.4",
    minSize: { height: "$row" },
    padding: { left: "$space.3" },
    background: "$surfaceSunken",
    border: 2,
    borderColor: "transparent",
    borderRadius: "$radius"
  },
  // (a Field's: its text in the room its control leaves (wrapping a word a line past it))
  fieldLabel: { flexShrink: 1, flexGrow: 1, minSize: { width: 0 }, color: "$ink" },
  // (the row's end: one width for every control, 55% of the row and at least 280, so every row's control starts and
  //  ends where its neighbours' do, whatever its label; the label takes the rest, cut with an ellipsis)
  fieldControl: {
    flexDirection: "column",
    flexShrink: 0,
    size: { width: "55%" },
    minSize: { width: 280 },
    margin: { left: "auto" }
  },
  // (a compact control's (a checkbox's, a small button's): as wide as it is, at the row's end, the label taking all
  //  the rest)
  // (smaller than the row: the room after it the row's start has, inside the focus's highlight)
  fieldCompact: { flexDirection: "column", flexShrink: 0, margin: { left: "auto", right: "$space.3" } },
  // (a Field with no label: its control across the whole row, from where the labels start to where the controls end)
  fieldWhole: { flexDirection: "column", flexGrow: 1, minSize: { width: 0 } },
  // (a PickList's button: its name at the start, the check of the value chosen at its end)
  pickName: { flexGrow: 1, flexShrink: 1, minSize: { width: 0 }, textWrapMode: "noWrap" },
  pickMark: { color: "$good", fontSize: "$icon", flexShrink: 0 },
  // (a SearchField: its field the room left beside the keyboard's button; the on-screen keyboard under them)
  search: { flexDirection: "column", gap: "$space.2", flexShrink: 0, size: { width: "100%" } },
  searchRow: { flexDirection: "row", alignItems: "center", gap: "$space.2", size: { width: "100%" } },
  searchIcon: { color: "$muted", fontSize: 20, flexShrink: 0 },
  searchText: { flexGrow: 1, flexShrink: 1, minSize: { width: 0 } },
  // (a search's field: lower than a row, no frame but while the focus is on it, its text at the start beside the icon)
  searchInput: {
    textAlign: "start",
    minSize: { width: 0, height: 40 },
    fontSize: "$text.small",
    background: "transparent",
    borderColor: "transparent",
    hover: { borderColor: "transparent", background: "$hover" },
    focus: { borderColor: "$focus" }
  },
  searchButton: {
    minSize: { height: 40 },
    padding: { left: "$space.3", right: "$space.3", top: "$space.1", bottom: "$space.1" },
    fontSize: "$text.small"
  },
  keys: { flexDirection: "column", gap: "$space.1", flexShrink: 0, size: { width: "100%" } },
  keyRow: { flexDirection: "row", justifyContent: "center", gap: "$space.1" },
  keyCap: {
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minSize: { width: 0, height: 44 },
    maxSize: { width: 72 },
    borderRadius: "$radius.small",
    border: 2,
    borderColor: "$border",
    background: "$surfaceSunken",
    color: "$ink",
    hover: { background: "$hover" },
    focus: { background: "$hover" },
    press: { background: "$accent", color: "$accentInk" }
  },
  keyWide: { flexGrow: 3, maxSize: { width: 216 } },
  // (a ReorderList: its items down, each its handle then its row; the held one raised, its edge lit. The edge is there
  //  at every time, so holding an item moves nothing)
  reorder: { flexDirection: "column", gap: "$space.3" },
  reorderItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: "$space.1",
    border: 2,
    borderColor: "transparent",
    borderRadius: "$radius"
  },
  reorderHeld: {
    background: "$surfaceRaised",
    borderColor: "$focus",
    boxShadow: { x: 0, y: 6, blur: 14, spread: 0, color: "$shadow" }
  },
  reorderHandle: {
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    alignSelf: "stretch",
    flexShrink: 0,
    size: { width: 36 }
  },
  reorderDots: { flexDirection: "row", gap: 4 },
  reorderDot: { size: { width: 4, height: 4 }, borderRadius: 2, background: "$muted" },
  reorderDotHeld: { background: "$focus" },
  reorderBody: { flexDirection: "column", flexGrow: 1, flexShrink: 1, minSize: { width: 0 } }
});
function withStyle(own, given) {
  return given === void 0 || given === null ? own : [own, given];
}
const made = /* @__PURE__ */ new Map();
function once(o) {
  const k = JSON.stringify(o);
  let v = made.get(k);
  if (v === void 0) {
    for (const [name, x] of Object.entries(o))
      if (x !== null && typeof x === "object")
        o[name] = Object.freeze(Array.isArray(x) ? [...x] : { ...x });
    v = Object.freeze(o);
    if (made.size < 512)
      made.set(k, v);
  }
  return v;
}
function flex(p) {
  const o = {};
  if (p.gap !== void 0) o.gap = p.gap;
  if (p.padding !== void 0) o.padding = p.padding;
  if (p.align !== void 0) o.alignItems = p.align;
  if (p.justify !== void 0)
    o.justifyContent = { between: "spaceBetween", around: "spaceAround", evenly: "spaceEvenly" }[p.justify] ?? p.justify;
  if (p.wrap !== void 0) o.flexWrap = p.wrap ? "wrap" : "noWrap";
  if (p.grow !== void 0) o.flexGrow = p.grow;
  return Object.keys(o).length ? once(o) : void 0;
}
function Row(p) {
  return /* @__PURE__ */ jsx(Box, { style: [s.row, flex(p), p.style], onLayout: p.onLayout, children: p.children });
}
function Column(p) {
  return /* @__PURE__ */ jsx(Box, { style: [s.column, flex(p), p.style], onLayout: p.onLayout, children: p.children });
}
function BuiltinTheme(p) {
  return /* @__PURE__ */ jsx(Box, { builtinTheme: true, style: [s.builtin, flex(p), p.style], onLayout: p.onLayout, children: p.children });
}
function Stack(p) {
  const kids = Array.isArray(p.children) ? p.children : [p.children];
  return /* @__PURE__ */ jsx(Box, { style: [s.stack, flex(p), p.style], onLayout: p.onLayout, children: kids.map((c, i) => i === 0 ? c : /* @__PURE__ */ jsx(Box, { style: s.over, children: c }, "over" + i)) });
}
function Grid(p) {
  return /* @__PURE__ */ jsx(
    Box,
    {
      style: [once({ display: "grid", gridTemplateColumns: p.columns ?? 2, gap: p.gap ?? "$space.3" }), flex(p), p.style],
      onLayout: p.onLayout,
      children: p.children
    }
  );
}
function Spacer(p) {
  return /* @__PURE__ */ jsx(Box, { style: p.size === void 0 ? s.grow : once({ size: { width: p.size, height: p.size }, flexShrink: 0 }) });
}
function Divider(p) {
  return /* @__PURE__ */ jsx(Box, { style: withStyle(p.vertical ? s.dividerAcross : s.divider, p.style) });
}
function Whole(p) {
  useEffect(() => {
    p.on();
  }, []);
  return null;
}
function Section(p) {
  if (p.collapsible !== false)
    return /* @__PURE__ */ jsx(ShutSection, { ...p });
  return /* @__PURE__ */ jsxs(Box, { style: [s.section, flex(p), p.style], onLayout: p.onLayout, children: [
    /* @__PURE__ */ jsx(Text, { style: s.sectionTitle, children: p.title }),
    p.rule ? /* @__PURE__ */ jsx(Divider, {}) : null,
    p.children
  ] });
}
function ShutSection(p) {
  const key = p.id ?? p.title;
  const [shut, setShut] = useState(shutSections.get(key) ?? p.shut === true);
  const [opened] = useState(!shut);
  const [rows, setRows] = useState(!shut);
  const [whole, setWhole] = useState(!shut);
  const [tall, setTall] = useState(null);
  const toggle = () => {
    shutSections.set(key, !shut);
    setShut(!shut);
    if (shut)
      setRows(true);
  };
  useEffect(() => {
    if (p.reveal && shut)
      toggle();
  }, [p.reveal]);
  const height = shut || !whole ? 0 : tall ?? (opened ? null : 0);
  const ease = once({
    flexDirection: "column",
    overflow: "clip",
    flexShrink: 0,
    ...height !== null ? { size: { height } } : {},
    ...tall !== null ? { transition: { size: { duration: 0.18, easing: "ease-out" } } } : {}
  });
  const eased = (z) => {
    if (shut && rows && z.height < 1) {
      setRows(false);
      setWhole(false);
    }
  };
  return /* @__PURE__ */ jsxs(Box, { style: [s.section, flex(p), p.style], onLayout: p.onLayout, children: [
    /* @__PURE__ */ jsxs(Pressable, { style: s.sectionHead, label: p.title, focusKey: `@section:${key}`, selected: !shut, onPress: toggle, children: [
      /* @__PURE__ */ jsx(Text, { style: [s.sectionTitle, s.sectionTitleIn], children: p.title }),
      p.value ? /* @__PURE__ */ jsx(Text, { style: [s.sectionValue, p.valueStyle], maxLines: 1, children: p.value }) : null,
      /* @__PURE__ */ jsx(Icon, { name: "chevron-down", style: [s.sectionChevron, shut ? s.sectionChevronShut : null] })
    ] }),
    p.rule ? /* @__PURE__ */ jsx(Divider, {}) : null,
    /* @__PURE__ */ jsx(Box, { style: ease, inert: shut || !whole, onLayout: eased, children: rows ? (
      // (every size heard: two in one batch of events may end where they started; setTall ignores the same)
      /* @__PURE__ */ jsxs(Box, { style: s.sectionRows, onLayout: (z) => setTall(z.height), children: [
        p.children,
        whole ? null : /* @__PURE__ */ jsx(Whole, { on: () => setWhole(true) })
      ] })
    ) : null })
  ] });
}
const shutSections = /* @__PURE__ */ new Map();
function Pages(p) {
  const [whole, setWhole] = useState([]);
  const last = useRef(null);
  if (whole.includes(p.at))
    last.current = p.at;
  const shown = last.current;
  const kept = whole.filter((k) => k === p.at || k === shown || p.keep?.includes(k));
  const keys = kept.includes(p.at) ? kept : [...kept, p.at];
  const done = (key) => {
    setWhole((was) => [...was.filter((k) => k !== key && (p.keep ?? []).includes(k)), key]);
    p.onWhole?.(key);
  };
  return /* @__PURE__ */ jsx(Fragment, { children: keys.map((k) => /* @__PURE__ */ jsx(Box, { style: [s.pagesPage, p.style, k === shown ? null : s.gone], children: p.page(k, k === shown, kept.includes(k) ? null : /* @__PURE__ */ jsx(Whole, { on: () => done(k) }, "@whole")) }, k)) });
}
function Page(p) {
  return /* @__PURE__ */ jsx(Box, { style: withStyle(s.page, p.style), hints: p.hints, children: p.children });
}
function PageBody(p) {
  return /* @__PURE__ */ jsx(Scroll, { style: s.pageFill, page: p.page, children: /* @__PURE__ */ jsx(Box, { style: withStyle(s.pageRows, p.style), children: p.children }) });
}
function SubPage(p) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsxs(Box, { style: s.pageHead, children: [
      /* @__PURE__ */ jsx(Pressable, { style: s.pageBack, label: p.back, focusKey: "@back", onPress: p.onBack, children: /* @__PURE__ */ jsx(Icon, { name: "chevron-left", style: s.chevron }) }),
      /* @__PURE__ */ jsx(Text, { style: s.pageTitle, maxLines: 1, children: p.title })
    ] }),
    p.children
  ] });
}
function Note(p) {
  const tone = p.tone === "muted" ? s.noteMuted : p.tone === "danger" ? s.noteDanger : null;
  return /* @__PURE__ */ jsx(Text, { style: [s.note, tone, p.small ? s.noteSmall : null, p.style], children: p.children });
}
function Fact(p) {
  return /* @__PURE__ */ jsxs(Box, { style: withStyle(s.fact, p.style), children: [
    /* @__PURE__ */ jsx(Text, { style: s.factLabel, children: p.label }),
    p.children ?? /* @__PURE__ */ jsx(Text, { style: s.factValue, children: p.value ?? "" })
  ] });
}
function Link(p) {
  const well = /* @__PURE__ */ jsxs(
    Pressable,
    {
      style: withStyle(p.inline ? s.link : [s.link, s.linkInRow], p.style),
      label: p.label,
      help: p.help,
      focusKey: p.focusKey,
      autoFocus: p.autoFocus,
      disabled: p.disabled,
      onPress: p.onPress,
      children: [
        /* @__PURE__ */ jsx(Text, { style: s.linkName, maxLines: 1, children: p.label }),
        p.children ?? null,
        p.value ? /* @__PURE__ */ jsx(Text, { style: s.linkValue, children: p.value }) : null,
        /* @__PURE__ */ jsx(Icon, { name: "chevron-right", style: s.chevron })
      ]
    }
  );
  return p.inline ? well : /* @__PURE__ */ jsx(Field, { children: well });
}
function Card(p) {
  return /* @__PURE__ */ jsx(
    Box,
    {
      style: [s.card, p.over ? s.cardOver : null, p.over && p.compact ? s.cardOverCompact : null, flex(p), p.style],
      onLayout: p.onLayout,
      children: p.children
    }
  );
}
function Badge(p) {
  const tone = p.tone === "accent" ? s.badgeAccent : p.tone === "danger" ? s.badgeDanger : null;
  return /* @__PURE__ */ jsx(Box, { style: [s.badge, tone, p.style], children: /* @__PURE__ */ jsx(Text, { style: s.badgeText, children: p.children }) });
}
const FILL_TONE = { accent: null, danger: s.fillDanger, warn: s.fillWarn, good: s.fillGood };
function Progress(p) {
  const max = p.max ?? 1;
  const v = p.value / max;
  const share = max > 0 && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 100) : 0;
  const fill = [
    s.fill,
    FILL_TONE[p.tone ?? "accent"],
    p.fillStyle ?? null,
    once({ size: { width: share + "%", height: "100%" } })
  ];
  return /* @__PURE__ */ jsx(Box, { style: withStyle(s.track, p.style), children: /* @__PURE__ */ jsx(Box, { style: fill }) });
}
function Button(p) {
  const label = typeof p.children === "string" || typeof p.children === "number" ? /* @__PURE__ */ jsx(Text, { style: s.label, children: p.children }) : p.children;
  return /* @__PURE__ */ jsx(
    Pressable,
    {
      style: withStyle(p.variant === "row" ? [s.field, s.buttonRow] : p.variant === "secondary" ? [s.button, s.buttonSecondary] : p.variant === "primary" ? [s.button, s.buttonPrimary] : p.variant === "ghost" ? [s.button, s.buttonGhost] : s.button, p.style),
      onPress: p.onPress,
      disabled: p.disabled,
      label: p.label,
      help: p.help,
      focusKey: p.focusKey,
      autoFocus: p.autoFocus,
      onFocus: p.onFocus,
      onBlur: p.onBlur,
      onReset: p.onReset,
      focusRow: p.variant === "row",
      children: label
    }
  );
}
function Checkbox(p) {
  const press = p.onChange ? () => p.onChange?.(!p.value) : void 0;
  if (p.label === void 0 || p.labelled === false) {
    return /* @__PURE__ */ jsx(
      Pressable,
      {
        style: withStyle(s.check, p.style),
        selected: p.value,
        disabled: p.disabled,
        label: p.label,
        help: p.help,
        focusKey: p.focusKey,
        autoFocus: p.autoFocus,
        onReset: p.onReset,
        onPress: press,
        children: /* @__PURE__ */ jsx(Icon, { name: "check", style: s.checkMark })
      }
    );
  }
  return /* @__PURE__ */ jsxs(
    Pressable,
    {
      style: withStyle(s.field, p.style),
      focusRow: true,
      selected: p.value,
      disabled: p.disabled,
      label: p.label,
      help: p.help,
      focusKey: p.focusKey,
      autoFocus: p.autoFocus,
      onReset: p.onReset,
      onPress: press,
      children: [
        /* @__PURE__ */ jsx(Text, { style: s.fieldLabel, maxLines: 1, children: p.label }),
        /* @__PURE__ */ jsx(Box, { style: s.fieldCompact, children: /* @__PURE__ */ jsx(Box, { style: s.check, children: /* @__PURE__ */ jsx(Icon, { name: "check", style: s.checkMark }) }) })
      ]
    }
  );
}
function Choice(p) {
  const { valueText, ...input } = p;
  return /* @__PURE__ */ jsx(ChoiceBase, { ...input, style: withStyle(s.choice, p.style), children: /* @__PURE__ */ jsx(ChoiceFace, { text: valueText ?? p.options[p.value] ?? "" }) });
}
const ChoiceFace = memo(function ChoiceFace2(p) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx(Box, { style: s.choiceEnd, part: "step", children: /* @__PURE__ */ jsx(Icon, { name: "chevron-left", style: s.choiceMark }) }),
    /* @__PURE__ */ jsx(Text, { part: "value", style: s.choiceValue, maxLines: 1, children: p.text }),
    /* @__PURE__ */ jsx(Box, { style: s.choiceEnd, part: "step", children: /* @__PURE__ */ jsx(Icon, { name: "chevron-right", style: s.choiceMark }) })
  ] });
});
const SliderFace = memo(function SliderFace2(p) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx(Box, { style: s.sliderTrack, part: "track", children: /* @__PURE__ */ jsx(Box, { style: s.sliderFill, part: "fill", children: /* @__PURE__ */ jsx(Box, { style: s.sliderThumbAt, children: /* @__PURE__ */ jsx(Box, { style: s.sliderThumb, part: "thumb" }) }) }) }),
    p.text ? /* @__PURE__ */ jsx(Text, { style: s.sliderValue, part: "value", maxLines: 1, children: "" }) : null
  ] });
});
const KeybindFace = memo(function KeybindFace2(p) {
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx(Text, { style: s.keyName, maxLines: 1, children: p.name }),
    /* @__PURE__ */ jsx(Text, { style: s.keyWait, maxLines: 1, children: "Press a key" })
  ] });
});
function Slider(p) {
  const text = p.options !== void 0 && p.options.length > 0 || p.unit !== void 0;
  return /* @__PURE__ */ jsx(SliderBase, { ...p, style: withStyle(s.slider, p.style), children: /* @__PURE__ */ jsx(SliderFace, { text }) });
}
function Keybind(p) {
  return /* @__PURE__ */ jsx(KeybindBase, { ...p, style: withStyle(s.keybind, p.style), children: /* @__PURE__ */ jsx(KeybindFace, { name: p.value === "" ? "-" : p.value }) });
}
function TextInput(p) {
  return /* @__PURE__ */ jsx(TextInputBase, { ...p, style: withStyle(p.multiline ? s.wellTall : s.well, p.style) });
}
const Tabs = TabsBase;
function HelpLine(p) {
  const [at, setAt] = useState({ label: "", help: "" });
  const none = at.help === "";
  return /* @__PURE__ */ jsx(Box, { style: withStyle(s.helpLine, p.style), onHelp: setAt, children: none ? /* @__PURE__ */ jsx(Text, { style: s.helpMuted, children: p.placeholder ?? "" }) : /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx(Text, { style: s.helpLabel, maxLines: 1, children: at.label }),
    /* @__PURE__ */ jsx(Text, { style: s.helpMuted, children: at.help })
  ] }) });
}
function Field(p) {
  if (p.label === void 0)
    return /* @__PURE__ */ jsx(Box, { style: withStyle(s.field, p.style), focusRow: true, children: /* @__PURE__ */ jsx(Box, { style: s.fieldWhole, children: p.children }) });
  return /* @__PURE__ */ jsxs(Box, { style: withStyle(s.field, p.style), focusRow: true, children: [
    /* @__PURE__ */ jsx(Text, { style: s.fieldLabel, maxLines: 1, children: p.label }),
    /* @__PURE__ */ jsx(Box, { style: p.compact ? s.fieldCompact : s.fieldControl, children: p.children })
  ] });
}
function SettingRow(p) {
  const spec = settingSpec(p.id);
  const [value, set] = useSetting(p.id);
  const [draft, setDraft] = useState(null);
  if (spec === null)
    throw new TypeError(`<SettingRow id="${p.id}">: its manifest (mod.toml) declares no setting "${p.id}"`);
  const help = spec.help ?? void 0;
  const typed = (parse, hidden) => /* @__PURE__ */ jsx(Field, { label: spec.label, style: p.style, children: /* @__PURE__ */ jsx(
    TextInput,
    {
      help,
      maxLength: spec.maxLength ?? void 0,
      placeholder: hidden && value ? "(set)" : void 0,
      value: draft ?? (hidden || value === null || value === void 0 ? "" : String(value)),
      onChange: (t) => setDraft(t),
      onSubmit: (t) => {
        setDraft(null);
        const v = parse(t);
        if (v === void 0) return;
        try {
          set(v);
        } catch {
        }
      }
    }
  ) });
  switch (spec.type) {
    case "toggle":
      return /* @__PURE__ */ jsx(Checkbox, { label: spec.label, help, value: value === true, onChange: (v) => set(v), style: p.style });
    case "choice":
      return /* @__PURE__ */ jsx(Field, { label: spec.label, style: p.style, children: /* @__PURE__ */ jsx(
        Choice,
        {
          help,
          options: spec.options ?? [],
          value: typeof value === "number" ? value : 0,
          onChange: (i) => set(i)
        }
      ) });
    case "slider":
      return /* @__PURE__ */ jsx(Field, { label: spec.label, style: p.style, children: /* @__PURE__ */ jsx(
        Slider,
        {
          help,
          min: spec.min ?? 0,
          max: spec.max ?? 1,
          step: spec.step ?? void 0,
          value: typeof value === "number" ? value : spec.min ?? 0,
          onChange: (v) => set(v)
        }
      ) });
    case "keybind": {
      const kept = value !== null && typeof value === "object" ? value : null;
      return /* @__PURE__ */ jsx(Field, { label: spec.label, style: p.style, children: /* @__PURE__ */ jsx(
        Keybind,
        {
          help,
          value: kept && kept.key ? kept.key : "",
          onChange: (k) => set({ key: k === "" ? null : k, pad: kept ? kept.pad : null })
        }
      ) });
    }
    case "number":
      return typed((t) => {
        const n = Number(t);
        return t.trim() !== "" && Number.isFinite(n) ? n : void 0;
      }, false);
    case "color":
      return typed((t) => t, false);
    default:
      return typed((t) => t, spec.secret === true);
  }
}
function PickList(p) {
  const heads = new Map((p.headings ?? []).map((h) => [h.first, h.label]));
  const out = [];
  let title = null;
  let rows = [];
  const flush = () => {
    if (title === null)
      out.push(...rows);
    else
      out.push(/* @__PURE__ */ jsx(Section, { title, collapsible: false, children: rows }, `@pick:${title}`));
    rows = [];
  };
  for (const o of p.options) {
    const head = heads.get(o.value);
    if (head !== void 0) {
      flush();
      title = head;
    }
    const chosen = o.value === p.value;
    rows.push(
      /* @__PURE__ */ jsx(Field, { children: /* @__PURE__ */ jsxs(
        Button,
        {
          variant: "secondary",
          label: o.label,
          help: p.help,
          disabled: p.disabled,
          autoFocus: chosen || void 0,
          focusKey: p.focusKey === void 0 ? void 0 : `${p.focusKey}:${o.value}`,
          onPress: () => p.onPick?.(o.value),
          children: [
            /* @__PURE__ */ jsx(Text, { style: s.pickName, children: o.label }),
            chosen ? /* @__PURE__ */ jsx(Icon, { name: "check", style: s.pickMark }) : null
          ]
        }
      ) }, o.value)
    );
  }
  flush();
  return /* @__PURE__ */ jsx(Fragment, { children: out });
}
function sameRow(a, b) {
  const x = a.item;
  const y = b.item;
  const keys = Object.keys(y);
  return a.onChange === b.onChange && keys.length === Object.keys(x).length && keys.every((k) => {
    const v = x[k], w = y[k];
    return Array.isArray(v) && Array.isArray(w) ? v.length === w.length && v.every((t, i) => t === w[i]) : Object.is(v, w);
  });
}
const ChecklistRow = memo(function ChecklistRow2({ item, onChange }) {
  const common = {
    label: item.label,
    focusKey: item.key,
    help: item.help,
    disabled: item.disabled,
    autoFocus: item.autoFocus
  };
  if (item.kind === "check")
    return /* @__PURE__ */ jsx(Checkbox, { ...common, value: item.value, onChange: (on) => onChange(item.key, on ? 1 : 0) });
  if (item.kind === "text")
    return /* @__PURE__ */ jsx(Field, { label: item.label, children: /* @__PURE__ */ jsx(Button, { ...common, variant: "secondary", disabled: true, children: item.text }) });
  return /* @__PURE__ */ jsx(Field, { label: item.label, children: item.kind === "count" ? /* @__PURE__ */ jsx(
    Slider,
    {
      ...common,
      value: item.value,
      min: item.min ?? 0,
      max: item.max,
      step: item.step ?? 1,
      unit: "",
      commitOnRelease: true,
      onChange: (v) => onChange(item.key, Math.round(v))
    }
  ) : /* @__PURE__ */ jsx(Choice, { ...common, options: item.levels, value: item.value, onChange: (i) => onChange(item.key, i) }) });
}, sameRow);
function Checklist(p) {
  const change = useRef(p.onChange);
  change.current = p.onChange;
  const [onChange] = useState(() => (key, value) => change.current?.(key, value));
  const out = [];
  for (const sec of p.sections) {
    if (!sec.items.length)
      continue;
    const rows = sec.items.map((item) => /* @__PURE__ */ jsx(ChecklistRow, { item, onChange }, item.key));
    if (sec.title === void 0)
      out.push(...rows);
    else {
      out.push(
        /* @__PURE__ */ jsx(
          Section,
          {
            id: sec.id,
            title: sec.title,
            reveal: sec.items.some((item) => item.autoFocus === true),
            children: rows
          },
          `@check:${sec.id ?? sec.title}`
        )
      );
    }
  }
  return /* @__PURE__ */ jsx(Fragment, { children: out });
}
function ScreenKeyboard(p) {
  const [at, setAt] = useState(0);
  const rows = p.layouts[at % Math.max(p.layouts.length, 1)] ?? [];
  const next = p.layouts.length > 1 ? p.layouts[(at + 1) % p.layouts.length] : void 0;
  const switchTo = next ? [...next[1] ?? next[0] ?? ""].slice(0, 3).join("") : "";
  const base = p.focusKey ?? "@keys";
  const key = (id, label, onPress, wide = false) => /* @__PURE__ */ jsx(
    Pressable,
    {
      style: wide ? [s.keyCap, s.keyWide] : s.keyCap,
      label,
      focusKey: `${base}:${id}`,
      onPress,
      children: /* @__PURE__ */ jsx(Text, { maxLines: 1, children: label })
    },
    id
  );
  return /* @__PURE__ */ jsxs(Box, { style: withStyle(s.keys, p.style), children: [
    rows.map((row, i) => /* @__PURE__ */ jsx(Box, { style: s.keyRow, children: [...row].map((c) => key(c, c, () => p.onKey(c))) }, `${at}:${i}`)),
    /* @__PURE__ */ jsxs(Box, { style: s.keyRow, children: [
      next ? key("@layout", switchTo, () => setAt(at + 1), true) : null,
      key("@space", p.spaceLabel, () => p.onKey(" "), true),
      key("@delete", p.deleteLabel, p.onDelete, true)
    ] })
  ] });
}
const LATIN = [["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"]];
function SearchField(p) {
  const [keys, setKeys] = useState(false);
  const base = p.focusKey ?? "@search";
  return /* @__PURE__ */ jsxs(Box, { style: withStyle(s.search, p.style), children: [
    /* @__PURE__ */ jsxs(Box, { style: s.searchRow, children: [
      /* @__PURE__ */ jsx(Icon, { name: "search", style: s.searchIcon }),
      /* @__PURE__ */ jsx(Box, { style: s.searchText, children: /* @__PURE__ */ jsx(
        TextInput,
        {
          style: s.searchInput,
          label: p.label,
          help: p.help,
          focusKey: base,
          value: p.value,
          placeholder: p.placeholder,
          maxLength: 64,
          onChange: p.onChange,
          onSubmit: p.onSubmit
        }
      ) }),
      /* @__PURE__ */ jsx(
        Button,
        {
          variant: "ghost",
          style: s.searchButton,
          label: p.keyboardLabel,
          help: p.keyboardLabel,
          focusKey: `${base}:keys`,
          onPress: () => setKeys(!keys),
          children: "ABC"
        }
      )
    ] }),
    keys ? /* @__PURE__ */ jsx(
      ScreenKeyboard,
      {
        layouts: p.layouts ?? LATIN,
        focusKey: `${base}:key`,
        spaceLabel: p.spaceLabel,
        deleteLabel: p.deleteLabel,
        onKey: (c) => p.onChange(p.value + c),
        onDelete: () => p.onChange([...p.value].slice(0, -1).join(""))
      }
    ) : null
  ] });
}
const PLAIN = { "\u0142": "l", "\xF8": "o", "\u0111": "d", "\xDF": "ss", "\xE6": "ae", "\u0153": "oe" };
function folded(text) {
  const low = text.toLowerCase().replace(/-/g, "");
  return /[^\x00-\x7f]/.test(low) ? low.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[łøđßæœ]/g, (c) => PLAIN[c] ?? c) : low;
}
const foldedItems = /* @__PURE__ */ new WeakMap();
function foldedItem(item) {
  let f = foldedItems.get(item);
  if (!f || f.of[0] !== item.label || f.of[1] !== item.keywords || f.of[2] !== item.help) {
    const label = folded(item.label);
    const named = `${label} ${folded(item.keywords ?? "")}`;
    f = { of: [item.label, item.keywords, item.help], label, named, all: `${named} ${folded(item.help ?? "")}` };
    foldedItems.set(item, f);
  }
  return f;
}
function searchItems(query, items) {
  const whole = folded(query).trim();
  const words = whole.split(/\s+/).filter((w) => w !== "");
  if (!words.length)
    return [];
  const ranks = [[], [], [], []];
  const has = (text) => {
    for (const w of words)
      if (!text.includes(w))
        return false;
    return true;
  };
  for (const item of items) {
    const { label, named, all } = foldedItem(item);
    if (has(all))
      ranks[label.startsWith(whole) ? 0 : has(label) ? 1 : has(named) ? 2 : 3].push(item);
  }
  return ranks.flat();
}
const Grip = memo(function Grip2(p) {
  const dot = [s.reorderDot, p.held ? s.reorderDotHeld : null];
  return /* @__PURE__ */ jsx(Box, { style: s.reorderHandle, part: "handle", children: [0, 1, 2].map((row) => /* @__PURE__ */ jsxs(Box, { style: s.reorderDots, children: [
    /* @__PURE__ */ jsx(Box, { style: dot }),
    /* @__PURE__ */ jsx(Box, { style: dot })
  ] }, row)) });
});
function ReorderList(p) {
  const [grabbed, setGrabbed] = useState(-1);
  const on = !p.disabled && p.items.length > 1;
  useEffect(() => {
    if (!on) setGrabbed(-1);
  }, [on]);
  const idle = [{ action: "grab", label: p.words.grab }];
  const holding = [
    { action: "updown", label: p.words.move },
    { action: "confirm", label: p.words.drop },
    { action: "back", label: p.words.cancel },
    { action: "grab", label: p.words.drop }
  ];
  return /* @__PURE__ */ jsx(
    Box,
    {
      style: withStyle(s.reorder, p.style),
      reorderSplit: p.split,
      onGrab: on ? setGrabbed : void 0,
      onReorder: on ? (m) => p.onReorder(m.from, m.to) : void 0,
      children: p.items.map((item, i) => {
        const held = on && grabbed === i;
        return /* @__PURE__ */ jsxs(
          Box,
          {
            style: held ? [s.reorderItem, s.reorderHeld] : s.reorderItem,
            hints: on ? held ? holding : idle : void 0,
            children: [
              on ? /* @__PURE__ */ jsx(Grip, { held }) : null,
              /* @__PURE__ */ jsx(Box, { style: s.reorderBody, children: p.render(item, i) })
            ]
          },
          p.keyOf(item)
        );
      })
    }
  );
}
export {
  Badge,
  BuiltinTheme,
  Button,
  Card,
  Checkbox,
  Checklist,
  Choice,
  Column,
  Divider,
  Fact,
  Field,
  Grid,
  HelpLine,
  Keybind,
  Link,
  Note,
  Page,
  PageBody,
  Pages,
  PickList,
  Progress,
  ReorderList,
  Row,
  ScreenKeyboard,
  SearchField,
  Section,
  SettingRow,
  Slider,
  Spacer,
  Stack,
  SubPage,
  Tabs,
  TextInput,
  searchItems
};
