import { useState, useEffect, useCallback } from "react";

// ─── CONSTANTS ───────────────────────────────────────────────────────────────

const STORAGE_KEY = "wf-planner-v2";

const FRICTION_OPTIONS = [
  { id: "data_gaps", icon: "📉", label: "Data gaps", desc: "missing, stale, duplicated, or never captured" },
  { id: "scattered_context", icon: "🧩", label: "Scattered context", desc: "info exists but spread across multiple tools or formats" },
  { id: "dependency", icon: "⏳", label: "Dependency on others", desc: "blocked until another person, team, or system delivers" },
  { id: "manual_work", icon: "🔁", label: "Manual work", desc: "repetitive steps done by hand, prone to error and slow" },
  { id: "no_visibility", icon: "🔍", label: "Poor visibility", desc: "no alerts or signals when something changes or needs attention" },
];

const frictionFromText = (text) => {
  if (!text) return "";
  const lower = text.toLowerCase();
  if (lower.includes("📉") || lower.includes("data gap")) return "data_gaps";
  if (lower.includes("🧩") || lower.includes("scattered")) return "scattered_context";
  if (lower.includes("⏳") || lower.includes("dependency") || lower.includes("blocked")) return "dependency";
  if (lower.includes("🔁") || lower.includes("manual") || lower.includes("repetitive")) return "manual_work";
  if (lower.includes("🔍") || lower.includes("visibility") || lower.includes("no alert")) return "no_visibility";
  return "";
};

const LLM_OPTIONS = [
  { id: "claude", name: "Claude (Anthropic)", desc: "Broad native tool connectors (Google Drive, Gmail, Notion, Slack, and more)." },
  { id: "chatgpt", name: "ChatGPT (OpenAI)", desc: "Broad native tool connectors (Google Drive, Notion, Slack, Salesforce, and more)." },
  { id: "gemini", name: "Gemini (Google)", desc: "Deep Google Workspace integration (Chrome, Gmail, Calendar, Drive, etc.). Marketplace extensions can read from non-Google tools like Slack or Asana, but no write-back. Advanced read/write requires Gemini CLI — not beginner-friendly." },
  { id: "notion", name: "Notion AI (multi-model)", desc: "Multi-model (Claude, GPT, Gemini) with AI that works natively across your Notion workspace. Connectors can read from external tools like Slack, Google Drive, and Jira, and write back to Notion. Best if Notion is already your hub." },
];

const DATA_ACCESS = [
  { id: "connected", icon: "🔗", label: "Connected" },
  { id: "connectable", icon: "🔌", label: "Connectable" },
  { id: "exportable", icon: "📤", label: "Exportable" },
  { id: "analog", icon: "📝", label: "Analog" },
];

const WORKED_EXAMPLE = {
  steps: [
    { name: "Document hub", detail: "Notion workspace serves as the central knowledge base — all data flows into or is referenced from here.", color: "#6366f1" },
    { name: "Native MCP connectors → email, calendar, Google Drive", detail: "LLM connects directly to Gmail, Google Calendar, and Google Drive via native connectors. Data flows automatically.", color: "#059669" },
    { name: "Zapier bridge → Slack", detail: "Zapier watches priority Slack channels and routes messages into the Notion hub on a schedule or trigger.", color: "#d97706" },
    { name: "Custom script bridge → professional community app", detail: "Claude Code wrote a custom script that pulls data from the community app's API and writes it to Notion.", color: "#dc2626" },
    { name: "Manual weekly imports → journal data", detail: "Weekly export from journal app (CSV or copy-paste) into a Notion database. No API available.", color: "#7c3aed" },
  ],
};

// ─── PARSER ──────────────────────────────────────────────────────────────────

function parseWorkflowDoc(text) {
  const workflows = [];
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const sections = normalized.split(/(?=^# Workflow )/m).filter(s => s.trim());

  for (const section of sections) {
    if (/^# Workflow X/m.test(section)) continue;
    const headerMatch = section.match(/^# Workflow \d+:\s*(.+)$/m);
    if (!headerMatch) continue;
    let rawName = headerMatch[1].trim();
    if (!rawName || rawName.length < 3) continue;
    let category = "work";
    if (/^Home\s*-/i.test(rawName)) category = "home";
    let name = rawName.replace(/^(?:Work|Home)\s*-\s*/i, "").trim();
    if (!name) name = rawName;

    let narrative = "";
    const narrativeMatch = section.match(/## The Narrative\s*\n([\s\S]*?)(?=\n## )/i);
    if (narrativeMatch) narrative = narrativeMatch[1].trim();

    let painPoints = "";
    const painMatch = narrative.match(/Core pain points?\s*:?\s*([\s\S]*?)$/i);
    if (painMatch) { painPoints = painMatch[1].trim(); narrative = narrative.substring(0, painMatch.index).trim(); }

    const steps = [];
    const lines = section.split("\n");
    let inTable = false, pastHeader = false;
    for (const line of lines) {
      if (/^\|\s*Step\s*\|/i.test(line)) { inTable = true; pastHeader = false; continue; }
      if (inTable && /^\|[\s-|]+\|$/.test(line.trim())) { pastHeader = true; continue; }
      if (inTable && pastHeader && line.startsWith("|")) {
        const cells = line.split("|").slice(1, -1).map(c => c.trim());
        if (cells.length >= 5) {
          const stepName = cells[0].replace(/^\d+\.?\s*/, "").trim();
          if (!stepName) continue;
          steps.push({ step: stepName, tools: cells[1] || "", data: cells[2] || "", action: cells[3] || "", friction: frictionFromText(cells[4]), frictionDetail: (cells[4] || "").replace(/^[📉🧩⏳🔁🔍]\s*/, "").trim() });
        }
      }
      if (inTable && pastHeader && !line.startsWith("|") && line.trim() !== "") inTable = false;
    }
    if (steps.length > 0 || narrative.length > 20) workflows.push({ name, category, narrative, painPoints, steps });
  }
  return workflows;
}

// ─── STYLES ──────────────────────────────────────────────────────────────────

const font = "'DM Sans', sans-serif";
const mono = "'IBM Plex Mono', monospace";
const t = {
  bg: "#FDFCFA", surface: "#fff", alt: "#F7F6F3", border: "#E8E6E1", focus: "#1a1a1a",
  text: "#1a1a1a", sub: "#666", muted: "#999",
  tipBg: "#F0F7F0", tipBd: "#C8DFC8", tipTx: "#2D5A2D",
  warnBg: "#FFF8EE", warnBd: "#F0E4CC", warnTx: "#8A6D2B",
  aiBg: "#FFF8EE", aiBd: "#F0E4CC", codeBg: "#EEF3FF", codeBd: "#D0DDFF",
};

// ─── COMPONENTS ──────────────────────────────────────────────────────────────

const Tip = ({ children, type = "tip" }) => {
  const c = type === "tip" ? { bg: t.tipBg, bd: t.tipBd, tx: t.tipTx, i: "💡" } : { bg: t.warnBg, bd: t.warnBd, tx: t.warnTx, i: "📌" };
  return <div style={{ padding: "12px 14px", backgroundColor: c.bg, border: `1px solid ${c.bd}`, borderRadius: "10px", marginBottom: "14px", fontSize: "13px", color: c.tx, lineHeight: "1.6", fontFamily: font }}>{c.i} {children}</div>;
};

const Btn = ({ onClick, children, disabled, primary, style: s }) => (
  <button onClick={disabled ? undefined : onClick} style={{
    padding: "10px 20px", borderRadius: "8px", border: primary ? "none" : `1px solid ${t.border}`,
    backgroundColor: primary ? (disabled ? "#ccc" : t.focus) : "transparent",
    color: primary ? "#fff" : t.sub, cursor: disabled ? "default" : "pointer",
    fontFamily: font, fontSize: "14px", fontWeight: "500", opacity: disabled ? 0.5 : 1, ...s,
  }}>{children}</button>
);

const DailyBrief = ({ visible }) => {
  if (!visible) return null;
  return (
    <div style={{ border: `1px solid ${t.border}`, borderRadius: "12px", overflow: "hidden", marginBottom: "20px" }}>
      <div style={{ padding: "14px 16px", backgroundColor: t.alt, borderBottom: `1px solid ${t.border}` }}>
        <div style={{ fontSize: "11px", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.08em", color: t.muted, fontFamily: font }}>Worked example</div>
        <div style={{ fontSize: "15px", fontWeight: "700", color: t.text, fontFamily: font, marginTop: "2px" }}>My centralized knowledge base</div>
        <div style={{ fontSize: "12px", color: t.sub, fontFamily: font, marginTop: "2px" }}>Bridges multiple data sources into a single Notion hub using native connectors, no-code automation, custom scripts, and manual imports.</div>
      </div>
      <div style={{ padding: "14px 16px" }}>
        {WORKED_EXAMPLE.steps.map((s, i) => (
          <div key={i} style={{ display: "flex", gap: "10px", marginBottom: i < 4 ? "10px" : 0, paddingBottom: i < 4 ? "10px" : 0, borderBottom: i < 4 ? `1px solid ${t.border}` : "none" }}>
            <div style={{ minWidth: "22px", height: "22px", borderRadius: "50%", backgroundColor: s.color + "18", border: `1.5px solid ${s.color}50`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "11px", fontWeight: "700", color: s.color, flexShrink: 0, marginTop: "1px", fontFamily: font }}>{i + 1}</div>
            <div>
              <div style={{ display: "inline-block", fontSize: "12px", fontWeight: "600", color: s.color, fontFamily: font, padding: "2px 8px", borderRadius: "6px", backgroundColor: s.color + "12", marginBottom: "3px" }}>{s.name}</div>
              <div style={{ fontSize: "12px", color: t.sub, marginTop: "1px", lineHeight: "1.5", fontFamily: font }}>{s.detail}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const DataFramework = () => {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginBottom: "10px" }}>
      <button onClick={() => setOpen(!open)} style={{ background: "none", border: "none", padding: "0 0 6px 0", cursor: "pointer", fontSize: "12px", color: t.muted, fontFamily: font, textDecoration: "underline" }}>
        {open ? "Hide" : "What do these categories mean? Data accessibility framework"} →
      </button>
      {open && (
        <div style={{ padding: "14px", backgroundColor: t.alt, border: `1px solid ${t.border}`, borderRadius: "10px", marginBottom: "10px", fontSize: "12px", lineHeight: "1.7", color: t.sub, fontFamily: font }}>
          <div style={{ fontWeight: "600", color: t.text, marginBottom: "6px", fontSize: "13px" }}>Data accessibility framework</div>
          <div style={{ marginBottom: "8px" }}>The solution for each friction point depends on <em>how accessible</em> the underlying data is. Four tiers:</div>
          <div style={{ marginBottom: "6px" }}><strong>🔗 Connected</strong> — your LLM already has a native connector or MCP integration. Data flows automatically. <em>Example: Gmail in Claude, Google Drive in Gemini.</em></div>
          <div style={{ marginBottom: "6px" }}><strong>🔌 Connectable</strong> — the tool has an API or webhooks, but no native LLM connector yet. You can bridge it. Options range from custom MCP connectors (your LLM can build these), AI-native workflow tools (n8n), no-code connectors (Zapier/Make), to newer agentic approaches (openClawd). <em>Example: a CRM with a REST API, a project tool with webhooks.</em></div>
          <div style={{ marginBottom: "6px" }}><strong>📤 Exportable</strong> — no API at all. Data can only come out manually (copy-paste, CSV download, screenshot, PDF export). Solutions: manual periodic export, browser automation/RPA, or building a capture workflow. <em>Example: a health portal, a banking app, legacy internal tools.</em></div>
          <div><strong>📝 Analog</strong> — not digital. Lives in someone's head, on a notepad, in verbal conversations. Must be captured into a digital format before anything else can happen. <em>Example: decisions made in passing, a partner's knowledge, handwritten notes.</em></div>
        </div>
      )}
    </div>
  );
};

// ─── MAIN ────────────────────────────────────────────────────────────────────

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState(0);

  const [workflows, setWorkflows] = useState([]);
  const [parseError, setParse] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(null);
  const [llm, setLlm] = useState(null);
  const [tools, setTools] = useState("");
  const [dataAccess, setDataAccess] = useState([]);
  const [dataAccessNotes, setDataAccessNotes] = useState("");
  const [hasOpsec, setHasOpsec] = useState(null);
  const [constraints, setConstraints] = useState("");
  const [firstBite, setFirstBite] = useState(null);
  const [showEx, setShowEx] = useState(false);
  const [fileName, setFileName] = useState("");
  const [rawText, setRawText] = useState("");

  const save = useCallback(async () => {
    try {
      const state = { step, workflows, selectedIdx, llm, tools, dataAccess, dataAccessNotes, hasOpsec, constraints, firstBite, fileName };
      await window.storage?.set(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}
  }, [step, workflows, selectedIdx, llm, tools, dataAccess, dataAccessNotes, hasOpsec, constraints, firstBite, fileName]);

  useEffect(() => {
    (async () => {
      try {
        const result = await window.storage?.get(STORAGE_KEY);
        if (result?.value) {
          const s = JSON.parse(result.value);
          if (s.workflows?.length) setWorkflows(s.workflows);
          if (s.step != null) setStep(s.step);
          if (s.selectedIdx != null) setSelectedIdx(s.selectedIdx);
          if (s.llm) setLlm(s.llm);
          if (s.tools) setTools(s.tools);
          if (s.dataAccess) setDataAccess(s.dataAccess);
          if (s.dataAccessNotes) setDataAccessNotes(s.dataAccessNotes);
          if (s.hasOpsec != null) setHasOpsec(s.hasOpsec);
          if (s.constraints) setConstraints(s.constraints);
          if (s.firstBite != null) setFirstBite(s.firstBite);
          if (s.fileName) setFileName(s.fileName);
        }
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);

  useEffect(() => { if (loaded) save(); }, [loaded, save]);

  const reset = async () => {
    setStep(0); setWorkflows([]); setSelectedIdx(null); setLlm(null);
    setTools(""); setDataAccess([]); setDataAccessNotes(""); setHasOpsec(null);
    setConstraints(""); setFirstBite(null); setFileName(""); setRawText(""); setParse(""); setShowEx(false);
    try { await window.storage?.delete(STORAGE_KEY); } catch (e) {}
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParse("");
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target.result;
      setRawText(text);
      const parsed = parseWorkflowDoc(text);
      if (parsed.length === 0) setParse("No workflows detected. Make sure your Notion export follows the template structure with '# Workflow 1: [Name]' headers and a process map table.");
      else { setWorkflows(parsed); setParse(""); setStep(1); }
    };
    reader.readAsText(file);
  };

  const handlePaste = () => {
    if (!rawText.trim()) return;
    const parsed = parseWorkflowDoc(rawText);
    if (parsed.length === 0) setParse("Couldn't detect workflows. Make sure it includes '# Workflow 1:' headers and process map tables from the template.");
    else { setWorkflows(parsed); setParse(""); setStep(1); }
  };

  const wf = selectedIdx !== null ? workflows[selectedIdx] : null;
  const llmData = LLM_OPTIONS.find(l => l.id === llm);
  const firstBiteStep = wf && firstBite !== null ? wf.steps[firstBite] : null;

  const getArch = () => {
    if (!llm) return null;
    const hasAnalog = dataAccess.includes("analog");
    const hasConnectable = dataAccess.includes("connectable");
    const hasExportable = dataAccess.includes("exportable");
    if (hasOpsec) {
      const hubStep = llm === "gemini" ? "Centralize your knowledge base in Google Drive"
        : llm === "notion" ? "Centralize your knowledge base in Notion"
        : "Centralize your knowledge base — pick one hub (Notion, Google Drive, SharePoint, Obsidian, etc.) where data flows into";
      return {
        title: "Bridged architecture",
        desc: "You have constraints that limit direct connectivity. Centralize what you can, bridge what's allowed, and manual-import the rest. This is what most people end up with — and it works well.",
        steps: [
          hubStep,
          `Connect allowed tools via native connectors in ${llmData.name}`,
          ...(hasConnectable ? ["For connectable tools: explore custom MCP, n8n, or Zapier/Make — your LLM can help evaluate the right bridge"] : []),
          ...(hasExportable ? ["For exportable-only tools: manual periodic export into your hub, or explore RPA for automated extraction — your LLM can help evaluate the right option"] : []),
          ...(hasAnalog ? ["For analog data: establish a capture point (shared note, voice memo → transcript, photo → OCR) before anything else"] : []),
          "Build in stages — start with what's connected, add bridges as needed",
        ],
      };
    }
    if (llm === "gemini") return {
      title: "Google Workspace native",
      desc: "Gemini's strength is deep Google integration. Non-Google tools will need bridges or data consolidation into Google Workspace.",
      steps: [
        "Identify which workflow parts already live in Google Workspace",
        ...(hasConnectable ? ["For connectable non-Google tools: bridge into Sheets or Drive via custom connector, n8n, or Zapier/Make"] : ["For non-Google data: bridge into Sheets or Drive"]),
        "Use Gemini with connected Google tools",
        ...(hasExportable ? ["For exportable-only tools: manual export into Drive on a regular cadence — your LLM can help evaluate the right option"] : []),
        ...(hasAnalog ? ["For analog data: capture into a Google Doc or Sheet first"] : []),
      ],
    };
    if (llm === "notion") return {
      title: "Notion-native",
      desc: "Notion AI works across your workspace with multi-model support. For external sources, connectors pull data in for search and Q&A, and you can build deeper integrations via Notion's API.",
      steps: [
        "Consolidate workflow data into Notion pages or databases",
        "Use Notion AI connectors to pull from Slack, Google Drive, Jira, etc.",
        ...(hasConnectable ? ["For connectable tools without Notion connectors: bridge via n8n, Zapier/Make, or Notion API integration"] : []),
        ...(hasExportable ? ["For exportable-only tools: manual import into Notion on a schedule — your LLM can help evaluate the right option"] : []),
        ...(hasAnalog ? ["For analog data: establish a capture workflow that routes into Notion"] : []),
        "Use the prompt sequence on the next screen within Notion AI",
      ],
    };
    if (hasAnalog || hasExportable) return {
      title: "Plug and play + capture layer",
      desc: `${llmData.name} has broad native connectors for your digital tools. But some of your data needs additional steps before it can flow into any automation.`,
      steps: [
        `Connect digital tools via native connectors in ${llmData.name}`,
        ...(hasConnectable ? ["For connectable tools: explore custom MCP connectors (your LLM can build these), n8n, or Zapier/Make"] : []),
        ...(hasExportable ? ["For exportable-only data: start with manual periodic exports, or explore RPA for automated extraction — your LLM can help evaluate the right option"] : []),
        ...(hasAnalog ? ["For analog data: establish a capture point (shared note, voice memo → transcript, photo → OCR) and route into your hub"] : []),
        "For tools without native connectors: create a custom MCP connector or use third-party connectors like Zapier/Make",
      ],
    };
    return {
      title: "Plug and play",
      desc: `${llmData.name} has broad native connectors for common tools. Connect them in your app settings — no technical setup needed.`,
      steps: [
        `Open ${llmData.name} settings and connect relevant tools`,
        "Verify connections (ask your LLM to pull something from a connected tool)",
        "Use the prompt sequence on the next screen",
        ...(hasConnectable ? ["For connectable tools without native connectors: explore custom MCP connectors, n8n, or Zapier/Make"] : ["For tools without native connectors: create a custom MCP connector or use third-party connectors like Zapier/Make"]),
      ],
    };
  };

  const genPrompts = () => {
    if (!wf || !llmData) return [];
    const processMap = wf.steps.map((s, i) => {
      const f = FRICTION_OPTIONS.find(fo => fo.id === s.friction);
      const tag = f ? `${f.icon} ${f.label}` : "none tagged";
      const detail = s.frictionDetail ? ` — ${s.frictionDetail}` : "";
      return `- Step ${i + 1}: "${s.step}" | Tools: ${s.tools || "n/a"} | Data: ${s.data || "n/a"} | Action: ${s.action || "n/a"} | Friction: ${tag}${detail}`;
    }).join("\n");
    const toolsList = tools || wf.steps.map(s => s.tools).filter(Boolean).join(", ");
    const dataDescriptions = { connected: "LLM has native connector or MCP", connectable: "Has API/webhooks but no native LLM connector yet", exportable: "No API — manual export only", analog: "Not digital — needs capture step first" };
    const dataNote = dataAccess.length > 0 ? `\nData accessibility across this workflow:\n${dataAccess.map(id => { const d = DATA_ACCESS.find(x => x.id === id); return d ? `- ${d.icon} ${d.label}: ${dataDescriptions[d.id]}` : ""; }).filter(Boolean).join("\n")}${dataAccessNotes ? "\nNotes: " + dataAccessNotes : ""}` : "";
    const biteContext = firstBiteStep ? `\n\nI want to start with this specific friction point: "${firstBiteStep.step}" (${FRICTION_OPTIONS.find(f => f.id === firstBiteStep.friction)?.label || "friction"}: ${firstBiteStep.frictionDetail || "see above"})` : "";

    return [
      { title: "Prompt 1: Analyze and plan", role: "Thinking Partner", prompt: `I'm improving a workflow and need your help as a thinking partner.\n\nWorkflow: "${wf.name}"\n${wf.narrative ? "\nNarrative:\n" + wf.narrative + "\n" : ""}${wf.painPoints ? "\nCore pain points:\n" + wf.painPoints + "\n" : ""}\nFull process map (each step with tools, data, actions, and friction):\n${processMap}\n\nMy tools: ${toolsList}${dataNote}${constraints ? "\nOpsec/IT constraints: " + constraints : ""}${biteContext}\n\nPlease:\n1. Confirm or challenge my choice of first friction point to address. If you think a different one would be a better starting point, explain why.\n2. Propose a specific improvement for my chosen friction point — automation, AI, or both. Be concrete about tools and connections.\n3. Classify: quick win (this week) or larger build?\n4. Be honest about what requires AI (summarization, judgment, language understanding) vs. simple automation (if X then Y, data fetching, formatting).\n5. Identify 2 additional high-impact friction points I should tackle next, with the same level of detail.` },
      { title: "Prompt 2: Get specific on setup", role: "Thinking Partner", prompt: `Let's go deeper on the improvement for "${firstBiteStep ? firstBiteStep.step : "the friction point we identified"}".\n\nGiven my tools (${toolsList}) and that I'm using ${llmData.name}:\n\n1. Walk me through exactly how to set this up. Step by step, assume I'm not technical.\n2. For each tool that needs connecting, recommend the best approach from these options (in order of preference):\n   - Native connector in my LLM app (if available)\n   - Custom MCP connector (can you build this for me?)\n   - AI-native workflow tool (n8n, etc.)\n   - No-code connector (Zapier/Make)\n   - Manual export or RPA\n3. Flag permissions, opsec, or access issues to check first.\n4. Walk me through the improved workflow end-to-end — what does a typical run look like?\n5. Clearly label which steps involve AI (summarizing? analyzing? generating?) vs. plain automation or code.\n6. Will the runs be AI-orchestrated, or script-orchestrated?` },
      { title: "Prompt 3: Build it", role: "Dev Partner", prompt: `I'm ready to build. Based on our plan for "${firstBiteStep ? firstBiteStep.step : "the improvement we designed"}":\n\nContext: In Prompts 1 and 2, we identified additional build priorities beyond this first bite. When building this first component, structure the code, configs, and architecture so they can extend cleanly to those next priorities without requiring a rewrite.\n\n1. Build the first version. If it's a system prompt, write it. If it's a Zapier flow, describe the exact config. If it's a script, write the code and walk me through running it.\n2. Include setup instructions — where to paste, what to click, what to configure.\n3. Make it testable immediately with real data.\n4. Pre-flight checklist: "Before you run this, verify: [x], [y], [z]"\n5. "What to watch for" — how do I know it's working? What are common failure points?` },
    ];
  };

  const arch = getArch();
  const prompts = genPrompts();

  const inp = { width: "100%", padding: "10px 12px", borderRadius: "8px", border: `1px solid ${t.border}`, fontSize: "14px", fontFamily: font, color: t.text, backgroundColor: "#fff", boxSizing: "border-box", outline: "none", lineHeight: "1.5" };
  const h2s = { fontSize: "20px", fontWeight: "700", color: t.text, fontFamily: font, marginBottom: "6px", letterSpacing: "-0.01em" };
  const ps = { fontSize: "14px", color: t.sub, lineHeight: "1.6", marginBottom: "14px", fontFamily: font };
  const lbl = { display: "block", fontSize: "13px", fontWeight: "600", color: t.text, marginBottom: "6px", fontFamily: font };

  if (!loaded) return <div style={{ padding: "40px", textAlign: "center", fontFamily: font, color: t.muted }}>Loading...</div>;

  const nav = (back, forward, ok = true) => (
    <div style={{ marginTop: "20px", display: "flex", justifyContent: back != null ? "space-between" : "flex-end" }}>
      {back != null && <Btn onClick={() => setStep(back)}>← Back</Btn>}
      {forward != null && <Btn primary onClick={() => setStep(forward)} disabled={!ok}>Next →</Btn>}
    </div>
  );

  const renderStep = () => {
    switch (step) {

      case 0: return (
        <div>
          <h2 style={h2s}>Upload your completed workflow map</h2>
          <p style={ps}>Export your completed template from Notion as Markdown, then upload it here. The tool will detect your workflows and process maps automatically.</p>
          <Tip>
            <strong>How to export from Notion:</strong> Open your completed template → click the <strong>⋯</strong> menu (top right) → Export → choose <strong>Markdown & CSV</strong> → download the .md file.
          </Tip>
          <div style={{ border: `2px dashed ${t.border}`, borderRadius: "12px", padding: "28px", textAlign: "center", marginBottom: "16px", backgroundColor: t.alt }}>
            <label style={{ cursor: "pointer" }}>
              <input type="file" accept=".md,.txt,.markdown,.text" onChange={handleFile} style={{ display: "none" }} />
              <div style={{ fontSize: "14px", fontWeight: "500", color: t.text, fontFamily: font, marginBottom: "4px" }}>
                {fileName ? `📄 ${fileName}` : "Click to upload your Notion export (.md)"}
              </div>
              <div style={{ fontSize: "12px", color: t.muted, fontFamily: font }}>
                {fileName ? "Upload a different file" : "Markdown file from Notion export"}
              </div>
            </label>
          </div>
          <div style={{ textAlign: "center", fontSize: "12px", color: t.muted, fontFamily: font, marginBottom: "12px" }}>— or paste your exported content below —</div>
          <textarea value={rawText} onChange={e => setRawText(e.target.value)} placeholder="Paste the contents of your Notion Markdown export here..." style={{ ...inp, minHeight: "120px", resize: "vertical", marginBottom: "10px" }} />
          {rawText && !workflows.length && <Btn primary onClick={handlePaste} style={{ width: "100%", marginBottom: "10px" }}>Parse pasted content</Btn>}
          {parseError && <div style={{ padding: "10px 14px", backgroundColor: "#FFF0F0", border: "1px solid #F0C8C8", borderRadius: "8px", fontSize: "13px", color: "#8B2D2D", fontFamily: font, marginBottom: "10px" }}>{parseError}</div>}
          {workflows.length > 0 && (
            <div style={{ padding: "12px 14px", backgroundColor: t.tipBg, border: `1px solid ${t.tipBd}`, borderRadius: "10px", marginBottom: "10px" }}>
              <div style={{ fontSize: "13px", color: t.tipTx, fontFamily: font }}>✅ Found {workflows.length} workflow{workflows.length > 1 ? "s" : ""}: {workflows.map(w => `"${w.name}"`).join(", ")}</div>
            </div>
          )}
          {workflows.length > 0 && nav(null, 1)}
        </div>
      );

      case 1: return (
        <div>
          <h2 style={h2s}>Which workflow do you want to improve?</h2>
          <p style={ps}>Pick one to focus on. Start with the one that annoys you most.</p>
          {workflows.map((w, i) => {
            const fc = w.steps.filter(s => s.friction).length;
            const sel = selectedIdx === i;
            return (
              <div key={i} onClick={() => { setSelectedIdx(i); setTools(w.steps.map(s => s.tools).filter(Boolean).join(", ")); setFirstBite(null); }}
                style={{ padding: "14px 16px", border: sel ? `2px solid ${t.focus}` : `1px solid ${t.border}`, borderRadius: "10px", cursor: "pointer", marginBottom: "8px", backgroundColor: sel ? t.alt : t.surface }}>
                <div style={{ fontSize: "14px", fontWeight: "600", fontFamily: font, color: t.text }}>{w.category === "work" ? "🏢" : "🏠"} {w.name}</div>
                <div style={{ fontSize: "12px", color: t.muted, marginTop: "3px", fontFamily: font }}>{w.steps.length} steps · {fc} friction points</div>
                {w.narrative && <div style={{ fontSize: "12px", color: t.sub, marginTop: "8px", lineHeight: "1.5", fontFamily: font, maxHeight: sel ? "none" : "60px", overflow: "hidden" }}>{w.narrative.substring(0, sel ? undefined : 200)}{!sel && w.narrative.length > 200 ? "..." : ""}</div>}
                {sel && w.painPoints && (
                  <div style={{ marginTop: "10px", padding: "10px 12px", backgroundColor: t.warnBg, border: `1px solid ${t.warnBd}`, borderRadius: "8px" }}>
                    <div style={{ fontSize: "11px", fontWeight: "600", color: t.warnTx, marginBottom: "4px", fontFamily: font }}>Core pain points:</div>
                    <div style={{ fontSize: "12px", color: t.warnTx, lineHeight: "1.5", fontFamily: font, whiteSpace: "pre-wrap" }}>{w.painPoints}</div>
                  </div>
                )}
                {sel && w.steps.filter(s => s.friction || s.frictionDetail).length > 0 && (
                  <div style={{ marginTop: "10px", paddingTop: "10px", borderTop: `1px solid ${t.border}` }}>
                    <div style={{ fontSize: "12px", fontWeight: "600", color: t.text, marginBottom: "6px", fontFamily: font }}>Friction points:</div>
                    {w.steps.filter(s => s.friction || s.frictionDetail).map((s, j) => {
                      const f = FRICTION_OPTIONS.find(fo => fo.id === s.friction);
                      return <div key={j} style={{ fontSize: "12px", color: t.sub, marginBottom: "4px", fontFamily: font, lineHeight: "1.5" }}>{f ? f.icon : "•"} <strong>{s.step}</strong>{s.frictionDetail ? ` — ${s.frictionDetail}` : ""}</div>;
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {nav(0, 2, selectedIdx !== null)}
        </div>
      );

      case 2: return (
        <div>
          <h2 style={h2s}>What LLM app do you use?</h2>
          <p style={ps}>This shapes your context architecture and which tools you can connect natively.</p>
          {LLM_OPTIONS.map(l => (
            <div key={l.id} onClick={() => setLlm(l.id)}
              style={{ padding: "14px 16px", border: llm === l.id ? `2px solid ${t.focus}` : `1px solid ${t.border}`, borderRadius: "10px", cursor: "pointer", marginBottom: "8px", backgroundColor: llm === l.id ? t.alt : t.surface }}>
              <div style={{ fontSize: "14px", fontWeight: "600", fontFamily: font, color: t.text }}>{l.name}</div>
              <div style={{ fontSize: "12px", color: t.sub, marginTop: "4px", lineHeight: "1.5", fontFamily: font }}>{l.desc}</div>
            </div>
          ))}
          {nav(1, 3, !!llm)}
        </div>
      );

      case 3: return (
        <div>
          <h2 style={h2s}>Tools, data, and constraints</h2>

          <label style={lbl}>Tools and data sources</label>
          <p style={{ fontSize: "12px", color: t.muted, marginBottom: "6px", fontFamily: font }}>Pre-filled from your workflow map. Edit or add as needed.</p>
          <textarea value={tools} onChange={e => setTools(e.target.value)} style={{ ...inp, minHeight: "70px", resize: "vertical", marginBottom: "20px" }} />

          <label style={lbl}>Data accessibility</label>
          <p style={{ fontSize: "12px", color: t.muted, marginBottom: "4px", fontFamily: font }}>Where does the data in this workflow actually live? Check all that apply.</p>
          <DataFramework />
          {DATA_ACCESS.map(d => {
            const on = dataAccess.includes(d.id);
            return (
              <div key={d.id} onClick={() => setDataAccess(on ? dataAccess.filter(x => x !== d.id) : [...dataAccess, d.id])}
                style={{ padding: "10px 14px", border: on ? `2px solid ${t.focus}` : `1px solid ${t.border}`, borderRadius: "10px", cursor: "pointer", marginBottom: "6px", backgroundColor: on ? t.alt : t.surface }}>
                <div style={{ fontSize: "13px", fontFamily: font, color: t.text, textAlign: "center" }}><span style={{ marginRight: "6px" }}>{d.icon}</span><strong>{d.label}</strong></div>
              </div>
            );
          })}
          {dataAccess.includes("connectable") && (
            <Tip><strong>Connectable tools have options.</strong> Your LLM can help you evaluate the right bridge: a custom MCP connector (your LLM builds it), an AI-native workflow tool like n8n, a no-code connector like Zapier/Make, or newer approaches like openClawd. The prompts will help you explore these with your LLM.</Tip>
          )}
          {dataAccess.includes("exportable") && (
            <Tip type="note"><strong>Exportable data has no programmatic access.</strong> Your options are manual periodic exports, browser automation (RPA) to extract it, or establishing a capture workflow that routes it into a connected tool. Start with manual — you can automate the export later.</Tip>
          )}
          {dataAccess.includes("analog") && (
            <Tip type="note"><strong>Analog data needs a capture step first.</strong> Before you can automate anything involving this information, establish a digital home — a shared note, a voice memo transcription, a photo-to-text flow. Your architecture will account for this.</Tip>
          )}
          <label style={{ ...lbl, marginTop: "12px" }}>Any other notes on data accessibility?</label>
          <textarea value={dataAccessNotes} onChange={e => setDataAccessNotes(e.target.value)} placeholder="e.g., 'I'm not sure about data access for a few of my tools — I need help investigating'" style={{ ...inp, minHeight: "50px", resize: "vertical", marginBottom: "20px", fontSize: "13px" }} />

          <label style={lbl}>Opsec or IT constraints?</label>
          <p style={{ fontSize: "12px", color: t.muted, marginBottom: "8px", fontFamily: font }}>Work laptop restrictions, tool and AI connectivity limitations, data that can't leave specific tools or workspaces, etc.</p>
          <div style={{ display: "flex", gap: "8px", marginBottom: "12px" }}>
            {[{ v: true, l: "Yes, some constraints" }, { v: false, l: "No, connect freely" }].map(({ v, l }) => (
              <div key={String(v)} onClick={() => setHasOpsec(v)} style={{ flex: 1, padding: "10px", border: hasOpsec === v ? `2px solid ${t.focus}` : `1px solid ${t.border}`, borderRadius: "10px", cursor: "pointer", textAlign: "center", backgroundColor: hasOpsec === v ? t.alt : t.surface, fontFamily: font, fontSize: "13px", fontWeight: hasOpsec === v ? "600" : "400", color: t.text }}>{l}</div>
            ))}
          </div>
          {hasOpsec && <textarea value={constraints} onChange={e => setConstraints(e.target.value)} placeholder="Describe your constraints..." style={{ ...inp, minHeight: "60px", resize: "vertical" }} />}
          {nav(2, 4, !!tools && hasOpsec !== null)}
        </div>
      );

      case 4: return (
        <div>
          <h2 style={h2s}>Your context architecture</h2>
          <p style={ps}>Based on your LLM, tools, data accessibility, and constraints.</p>
          {arch && (
            <div style={{ padding: "16px", backgroundColor: t.alt, border: `1px solid ${t.border}`, borderRadius: "12px", marginBottom: "16px" }}>
              <div style={{ fontSize: "11px", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.08em", color: t.muted, fontFamily: font }}>Recommended route</div>
              <div style={{ fontSize: "17px", fontWeight: "700", color: t.text, marginTop: "4px", marginBottom: "6px", fontFamily: font }}>{arch.title}</div>
              <div style={{ fontSize: "13px", color: t.sub, lineHeight: "1.6", marginBottom: "12px", fontFamily: font }}>{arch.desc}</div>
              {arch.steps.map((s, i) => (
                <div key={i} style={{ display: "flex", gap: "8px", marginBottom: "5px" }}>
                  <span style={{ fontSize: "12px", fontWeight: "700", color: t.muted, minWidth: "16px", fontFamily: font }}>{i + 1}.</span>
                  <span style={{ fontSize: "13px", color: t.text, lineHeight: "1.5", fontFamily: font }}>{s}</span>
                </div>
              ))}
            </div>
          )}
          <button onClick={() => setShowEx(!showEx)} style={{ width: "100%", padding: "10px", border: `1px solid ${t.border}`, borderRadius: "8px", backgroundColor: showEx ? t.alt : "transparent", cursor: "pointer", fontFamily: font, fontSize: "13px", color: t.sub, marginBottom: "4px" }}>
            {showEx ? "Hide" : "👀 See"} how this works in practice — my centralized knowledge base
          </button>
          <DailyBrief visible={showEx} />
          {nav(3, 5)}
        </div>
      );

      case 5: return (
        <div>
          <h2 style={h2s}>Pick your first bite</h2>
          <p style={ps}>Don't automate the whole workflow. Pick ONE friction point — the smallest, most annoying one. The one that makes you sigh every single time.</p>
          <div style={{ padding: "14px", border: `1px solid ${t.border}`, borderRadius: "10px", marginBottom: "14px" }}>
            <div style={{ fontSize: "13px", fontWeight: "600", color: t.text, marginBottom: "8px", fontFamily: font }}>A good first bite is:</div>
            {["One you feel every day (or every time the workflow runs)", "One where tools are in your LLM's connector list", "One where you'll know immediately if it's working"].map((x, i) => <div key={i} style={{ fontSize: "13px", color: t.sub, marginBottom: "3px", fontFamily: font }}>✓ {x}</div>)}
            <div style={{ fontSize: "13px", color: "#c00", marginTop: "3px", fontFamily: font }}>✗ NOT the most complex or highest-stakes step</div>
          </div>
          <Tip type="note">Look at your <strong>🔁 Manual work</strong> and <strong>🧩 Scattered context</strong> friction points first. These are the easiest to automate and the most satisfying to fix.</Tip>

          <label style={{ ...lbl, marginTop: "16px" }}>Select the friction point to tackle first:</label>
          {wf && wf.steps.filter(s => s.friction || s.frictionDetail).map((s, j) => {
            const realIdx = wf.steps.indexOf(s);
            const f = FRICTION_OPTIONS.find(fo => fo.id === s.friction);
            const sel = firstBite === realIdx;
            return (
              <div key={j} onClick={() => setFirstBite(realIdx)}
                style={{ padding: "12px 14px", border: sel ? `2px solid ${t.focus}` : `1px solid ${t.border}`, borderRadius: "10px", cursor: "pointer", marginBottom: "6px", backgroundColor: sel ? t.alt : t.surface }}>
                <div style={{ fontSize: "13px", fontFamily: font, color: t.text }}>{f ? f.icon : "•"} <strong>{s.step}</strong></div>
                {s.frictionDetail && <div style={{ fontSize: "12px", color: t.sub, marginTop: "3px", lineHeight: "1.5", fontFamily: font }}>{s.frictionDetail}</div>}
              </div>
            );
          })}
          {nav(4, 6, firstBite !== null)}
        </div>
      );

      case 6: return (
        <div>
          <h2 style={h2s}>Your prompt sequence</h2>
          <p style={ps}>Open a new conversation in {llmData?.name}. Run these in order — each builds on the last.</p>
          {firstBiteStep && (
            <div style={{ padding: "10px 14px", backgroundColor: t.warnBg, border: `1px solid ${t.warnBd}`, borderRadius: "10px", marginBottom: "14px" }}>
              <div style={{ fontSize: "12px", color: t.warnTx, fontFamily: font }}>🎯 Targeting: <strong>{firstBiteStep.step}</strong></div>
            </div>
          )}
          {prompts.map((pr, i) => (
            <div key={i} style={{ border: `1px solid ${t.border}`, borderRadius: "10px", marginBottom: "12px", overflow: "hidden" }}>
              <div style={{ padding: "10px 14px", backgroundColor: t.alt, borderBottom: `1px solid ${t.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: "13px", fontWeight: "600", fontFamily: font, color: t.text }}>{pr.title}</span>
                <span style={{ fontSize: "11px", padding: "2px 7px", borderRadius: "4px", backgroundColor: i < 2 ? t.codeBg : t.aiBg, color: i < 2 ? "#3B5998" : "#B8860B", fontFamily: font, fontWeight: "500" }}>{pr.role}</span>
              </div>
              <div style={{ padding: "12px 14px" }}>
                <pre style={{ fontSize: "12px", lineHeight: "1.6", whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: mono, color: "#333", margin: 0 }}>{pr.prompt}</pre>
                <button onClick={() => navigator.clipboard?.writeText(pr.prompt)} style={{ marginTop: "8px", padding: "5px 12px", fontSize: "11px", backgroundColor: "transparent", border: `1px solid ${t.border}`, borderRadius: "6px", cursor: "pointer", color: t.sub, fontFamily: font }}>Copy prompt</button>
              </div>
            </div>
          ))}
          <div style={{ textAlign: "center", padding: "20px", backgroundColor: t.alt, borderRadius: "12px", marginTop: "16px" }}>
            <div style={{ fontSize: "16px", marginBottom: "6px" }}>🛠️</div>
            <div style={{ fontSize: "15px", fontWeight: "600", color: t.text, marginBottom: "4px", fontFamily: font }}>You have everything you need. Go build.</div>
            <div style={{ fontSize: "13px", color: t.sub, fontFamily: font }}>Start small. Learn. Refine. Add.</div>
          </div>
          {nav(5, 7)}
        </div>
      );

      case 7: return (
        <div>
          <h2 style={h2s}>Assess your new workflow</h2>
          <p style={ps}>Read the label: code vs. automation vs. AI.</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", marginBottom: "16px" }}>
            <div style={{ padding: "12px", backgroundColor: t.codeBg, borderRadius: "10px", border: `1px solid ${t.codeBd}` }}>
              <div style={{ fontSize: "12px", fontWeight: "700", color: "#3B5998", marginBottom: "4px", fontFamily: font }}>⚙️ Code</div>
              <div style={{ fontSize: "11px", color: t.sub, lineHeight: "1.5", fontFamily: font }}>A script or program you (or your AI) wrote. API calls, data transformation, scheduling logic.</div>
            </div>
            <div style={{ padding: "12px", backgroundColor: "#f0f7ff", borderRadius: "10px", border: "1px solid #c4d9f2" }}>
              <div style={{ fontSize: "12px", fontWeight: "700", color: "#2563eb", marginBottom: "4px", fontFamily: font }}>🔗 Automation</div>
              <div style={{ fontSize: "11px", color: t.sub, lineHeight: "1.5", fontFamily: font }}>A no-code tool or pre-built connector runs the logic. Zapier, Make, MCP connectors, native app integrations.</div>
            </div>
            <div style={{ padding: "12px", backgroundColor: t.aiBg, borderRadius: "10px", border: `1px solid ${t.aiBd}` }}>
              <div style={{ fontSize: "12px", fontWeight: "700", color: "#B8860B", marginBottom: "4px", fontFamily: font }}>🧠 AI</div>
              <div style={{ fontSize: "11px", color: t.sub, lineHeight: "1.5", fontFamily: font }}>A model reasons, summarizes, judges, or generates. The step requires language understanding.</div>
            </div>
          </div>

          <div style={{ padding: "14px", backgroundColor: t.tipBg, border: `1px solid ${t.tipBd}`, borderRadius: "10px", marginBottom: "16px" }}>
            <div style={{ fontSize: "13px", fontWeight: "600", color: t.tipTx, marginBottom: "4px", fontFamily: font }}>Why this matters</div>
            <div style={{ fontSize: "12px", color: t.tipTx, lineHeight: "1.6", fontFamily: font }}>When you can label each step, you can more effectively troubleshoot (bad AI output, or bad data feeding it?), optimize cost (AI steps are the expensive ones), and internalize what you built. This helps you go from "I use AI" to "I architect systems with AI."</div>
          </div>

          <div style={{ padding: "16px", border: `1px solid ${t.border}`, borderRadius: "12px", marginBottom: "16px" }}>
            <div style={{ fontSize: "13px", fontWeight: "700", color: t.text, marginBottom: "4px", fontFamily: font }}>Assess your workflow</div>
            <div style={{ fontSize: "12px", color: t.sub, marginBottom: "12px", lineHeight: "1.5", fontFamily: font }}>Copy this prompt into your {llmData?.name || "LLM"} conversation after building your workflow:</div>
            <div style={{ padding: "12px", backgroundColor: t.alt, borderRadius: "8px", marginBottom: "10px" }}>
              <pre style={{ fontSize: "12px", lineHeight: "1.6", whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: mono, color: "#333", margin: 0 }}>{`Review the workflow we just built. For each step in a single run:

1. Label it:
   ⚙️ CODE — a script or program handling logic, API calls, data movement.
   🔗 AUTOMATION — a no-code tool or pre-built connector (Zapier, Make, MCP connector, native integration) running rule-based logic.
   🧠 AI — language understanding, judgment, summarization, or generation.

2. For any 🧠 AI step — could this be replaced with a rule or automation?

3. Then answer: who is driving the overall workflow?
   - A script or automation controls the sequence and calls AI for specific steps → script/automation with AI steps.
   - The AI decides what to do next based on what it finds → agent.

4. Show me the full step list with labels, then tell me which type this is and why.

5. For the 🧠 AI steps, evaluate the context architecture. Is it optimized?`}</pre>
            </div>
            <button onClick={() => navigator.clipboard?.writeText(`Review the workflow we just built. For each step in a single run:\n\n1. Label it:\n   ⚙️ CODE — a script or program handling logic, API calls, data movement.\n   🔗 AUTOMATION — a no-code tool or pre-built connector (Zapier, Make, MCP connector, native integration) running rule-based logic.\n   🧠 AI — language understanding, judgment, summarization, or generation.\n\n2. For any 🧠 AI step — could this be replaced with a rule or automation?\n\n3. Then answer: who is driving the overall workflow?\n   - A script or automation controls the sequence and calls AI for specific steps → script/automation with AI steps.\n   - The AI decides what to do next based on what it finds → agent.\n\n4. Show me the full step list with labels, then tell me which type this is and why.\n\n5. For the 🧠 AI steps, evaluate the context architecture. Is it optimized?`)} style={{ padding: "5px 12px", fontSize: "11px", backgroundColor: "transparent", border: `1px solid ${t.border}`, borderRadius: "6px", cursor: "pointer", color: t.sub, fontFamily: font }}>Copy prompt</button>
          </div>

          <div style={{ marginTop: "16px" }}><Btn onClick={() => setStep(6)}>← Back</Btn></div>
        </div>
      );

      default: return null;
    }
  };

  const stepLabels = ["Upload", "Select", "LLM", "Tools", "Architecture", "First Bite", "Prompts", "Assess"];

  return (
    <div style={{ maxWidth: "640px", margin: "0 auto", padding: "24px 16px", fontFamily: font, minHeight: "100vh", backgroundColor: t.bg }}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet" />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
        <div>
          <div style={{ fontSize: "22px", fontWeight: "700", color: t.text, letterSpacing: "-0.02em" }}>Workflow Improvement Planner</div>
          <div style={{ fontSize: "13px", color: t.sub, marginTop: "2px" }}>Upload your map. Get your plan. Build your first automation.</div>
          <a href="https://snehaishosting.substack.com/" target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: "6px", fontSize: "11px", fontWeight: "500", color: "#8B7355", backgroundColor: "#FAF5EE", padding: "3px 10px", borderRadius: "20px", textDecoration: "none", fontFamily: font, border: "1px solid #E8DFD1" }}>snehaishosting.substack.com</a>
        </div>
        {step > 0 && <button onClick={reset} style={{ padding: "4px 10px", fontSize: "11px", border: `1px solid ${t.border}`, borderRadius: "5px", backgroundColor: "transparent", cursor: "pointer", color: t.muted, fontFamily: font }}>Reset</button>}
      </div>
      <div style={{ display: "flex", gap: "2px", marginBottom: "24px" }}>
        {stepLabels.map((l, i) => (
          <div key={i} style={{ flex: 1, textAlign: "center" }}>
            <div style={{ height: "3px", borderRadius: "2px", backgroundColor: i <= step ? t.focus : t.border, transition: "background-color 0.3s", marginBottom: "4px" }} />
            <span style={{ fontSize: "9px", fontFamily: font, color: i <= step ? t.text : t.muted, fontWeight: i === step ? "600" : "400" }}>{l}</span>
          </div>
        ))}
      </div>
      {renderStep()}
    </div>
  );
}
