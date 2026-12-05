import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import PizZip from "pizzip";
import { fillTemplate, tagTree } from "@/lib/docfill";
import { GENERATED_WPS, checkTemplate, fillGenerated, loadTemplate } from "@/features/docgen/registry";
import { WP07, meetingDocData, type MeetingDocSource } from "@/features/meetings/wp07";

const DEFAULTS = path.resolve("templates-default");
const WP07_DIR = path.join("02_Project Plan Execution, Assessment and Control (PM.02-PM.03)", "05_WP07_Meeting Record");
const WP07_FILE = "WP07_meeting_record.docx";

let overrideRoot: string;
const saved = { dir: process.env.TEMPLATES_DIR, def: process.env.TEMPLATES_DEFAULT_DIR };

beforeEach(() => {
  overrideRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wp07-")));
  process.env.TEMPLATES_DIR = overrideRoot;
  process.env.TEMPLATES_DEFAULT_DIR = DEFAULTS;
});
afterEach(() => {
  fs.rmSync(overrideRoot, { recursive: true, force: true });
  for (const [key, value] of [["TEMPLATES_DIR", saved.dir], ["TEMPLATES_DEFAULT_DIR", saved.def]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const shipped = () => fs.readFileSync(path.join(DEFAULTS, WP07_DIR, WP07_FILE));

function parts(buf: Buffer): Record<string, string> {
  const zip = new PizZip(buf);
  const out: Record<string, string> = {};
  for (const name of Object.keys(zip.files)) if (/^word\/(document|header\d*|footer\d*)\.xml$/.test(name)) out[name] = zip.file(name)!.asText();
  return out;
}
const textOf = (xml: string) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");

/** Writes an override WP07 template whose document.xml is the shipped one passed through `edit`. */
function override(edit: (xml: string) => string) {
  const zip = new PizZip(shipped());
  zip.file("word/document.xml", edit(zip.file("word/document.xml")!.asText()));
  const dir = path.join(overrideRoot, WP07_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, WP07_FILE), zip.generate({ type: "nodebuffer" }));
}

const HEADINGS = [
  "Purpose of meeting",
  "Name of attendees",
  "Date, place held",
  "Reference to previous minutes",
  "What was accomplished",
  "Related issues",
  "Any open issues",
  "Agreements",
  "Next meeting, if any",
];
const TABLE_HEADERS = ["ลำดับ", "ชื่อ-สกุล", "ตำแหน่ง", "หน่วยงาน", "บทบาทในโครงการ", "ประเด็นค้าง", "ผู้รับผิดชอบ", "กำหนดชี้แจง", "สถานะ"];

describe("shipped WP07 template", () => {
  test("is registered and passes the check", async () => {
    expect(GENERATED_WPS.WP07).toBe(WP07);
    expect(await checkTemplate("WP07")).toEqual({ ok: true });
  });

  test("the file's tag tree is exactly the declared structure", () => {
    const expected = Object.fromEntries(
      WP07.structure.map((n) => [n.name, Object.fromEntries((n.inner ?? []).map((t) => [t.name, {}]))]),
    );
    expect(tagTree(shipped())).toEqual(expected);
  });

  test("the flat tag list for the admin card is derived from the structure", () => {
    expect(WP07.tags.filter((t) => t.loop === "attendees").map((t) => t.name)).toEqual(["no", "name", "position", "organization", "role"]);
    expect(WP07.tags.find((t) => t.name === "purpose")).toEqual({ name: "purpose", meaning: "1 วัตถุประสงค์การประชุม" });
  });

  test("the sample fills every tag: headings, table headers and sample values stay; no tag is left", () => {
    const out = parts(fillTemplate(shipped(), WP07.sample));
    const all = Object.values(out).map(textOf).join("\n");
    expect(all).not.toMatch(/[{}]/);
    for (const h of [...HEADINGS, ...TABLE_HEADERS]) expect(all).toContain(h);
    for (const v of ["MR-2569-03", "ระบบบริหารโครงการ", "สมชาย ใจดี", "ทบทวนแผนงานครั้งที่ 1", "ปิดแล้ว (T-012)", "09:30 – 11:30 น.", "☑", "☐"]) {
      expect(all).toContain(v);
    }
    expect(textOf(out["word/header1.xml"])).toContain("MR-2569-03");
    expect(textOf(out["word/header1.xml"])).toContain("1.0");
  });

  test("a meeting with empty lists still gives a valid document: every cell keeps a paragraph", () => {
    const data = meetingDocData(source({ attendees: [], items: [], previous: null, nextTopic: null, nextDate: null }));
    const buf = fillTemplate(shipped(), data);
    const reopened = parts(buf);
    const doc = reopened["word/document.xml"];
    const cells = doc.match(/<w:tc>[\s\S]*?<\/w:tc>/g)!;
    expect(cells.length).toBeGreaterThan(20);
    // every </w:tc> is directly preceded by a paragraph end
    expect(doc).not.toMatch(/(?<!<\/w:p>|<w:p\/>)<\/w:tc>/);
    const text = textOf(doc);
    expect(text).not.toMatch(/[{}]/);
    for (const h of [...HEADINGS, ...TABLE_HEADERS]) expect(text).toContain(h);
    expect(text).not.toContain("undefined");
  });

  test("blank data gives 3 numbered empty rows in both tables and both boxes unticked", () => {
    const doc = parts(fillTemplate(shipped(), WP07.blank))["word/document.xml"];
    const rows = (doc.match(/<w:tr>[\s\S]*?<\/w:tr>/g) ?? []).map(textOf);
    expect(rows.filter((r) => /^[123]$/.test(r))).toEqual(["1", "2", "3", "1", "2", "3"]);
    expect(textOf(doc)).toContain("☐  Draft");
    expect(textOf(doc)).toContain("☐  Approved");
    expect(textOf(doc)).not.toMatch(/[{}]|undefined/);
  });

  test("user text with braces and markup is printed literally", () => {
    const data = meetingDocData(source({ topic: "ทดสอบ {purpose} <b> & {#x}", purpose: "บรรทัด 1\nบรรทัด 2" }));
    const doc = parts(fillTemplate(shipped(), data))["word/document.xml"];
    expect(doc).toContain("ทดสอบ {purpose} &lt;b&gt; &amp; {#x}");
    expect(doc).toMatch(/บรรทัด 1<\/w:t><\/w:r><w:r>(?:<w:rPr>[\s\S]*?<\/w:rPr>)?<w:br\/>/);
  });
});

describe("ESM logo, meeting type and signers in the template", () => {
  const OLD = () => fs.readFileSync(path.resolve("tests/fixtures/WP07_meeting_record_before_signers.docx"));

  test("the header carries the ESM logo as an embedded png with its relationship, and the name ESM", () => {
    const zip = new PizZip(fillTemplate(shipped(), WP07.sample));
    const header = zip.file("word/header1.xml")!.asText();
    const rels = zip.file("word/_rels/header1.xml.rels")!.asText();
    const rid = /<a:blip [^>]*r:embed="([^"]+)"/.exec(header)?.[1];
    expect(rid).toBeTruthy();
    const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels);
    const media = `word/${target?.[1] ?? target?.[2]}`;
    expect(media).toMatch(/^word\/media\/.+\.png$/);
    expect(zip.file(media)!.asNodeBuffer().equals(fs.readFileSync(path.resolve("public/brand/esm-logo.png")))).toBe(true);
    expect(zip.file("[Content_Types].xml")!.asText()).toMatch(/Extension="png"/);
    expect(textOf(header)).toContain("ESM");
    expect(textOf(header)).not.toContain("[LOGO]");
    expect(textOf(header)).not.toContain("Company Name");
  });

  test("the type row and both signer blocks are filled", () => {
    const data = meetingDocData(
      source({
        type: "EXTERNAL",
        signer1: { fullName: "ลูกค้า ก", position: "ผู้อำนวยการ", organization: "บริษัท ลูกค้า", projectRole: null },
        signer2: { fullName: "สมชาย ใจดี", position: "หัวหน้าฝ่าย", organization: "ESM", projectRole: "ผู้จัดการโครงการ" },
      }),
    );
    const text = textOf(parts(fillTemplate(shipped(), data))["word/document.xml"]);
    expect(text).toContain("ประเภทการประชุมภายนอก");
    expect(text).toContain("ลงชื่อผู้อำนวยการ");
    expect(text).toContain("( ลูกค้า ก )");
    expect(text).toContain("ตำแหน่ง : ผู้อำนวยการ — บริษัท ลูกค้า");
    expect(text).toContain("ลงชื่อผู้จัดการโครงการ");
    expect(text).toContain("( สมชาย ใจดี )");
    expect(text).toContain("ตำแหน่ง : หัวหน้าฝ่าย — ESM");
  });

  test("no signer chosen gives today's signature block; blank form likewise with an empty type", () => {
    for (const data of [meetingDocData(source()), WP07.blank]) {
      const text = textOf(parts(fillTemplate(shipped(), data))["word/document.xml"]);
      expect(text).toContain("ลงชื่อผู้แทนลูกค้า (Customer)");
      expect(text).toContain("ลงชื่อผู้จัดการโครงการ (Project Manager)");
      expect(text).toContain("( ...................................................... )");
      expect(text).toContain("ตำแหน่ง : ผู้แทนผู้ใช้งานหลัก (Customer)");
      expect(text).toContain("ตำแหน่ง : ผู้จัดการโครงการ (Project Manager)");
      expect(text).not.toMatch(/[{}]|undefined/);
    }
    expect((WP07.blank as Record<string, unknown>).meetingType).toBe("");
  });

  test("an override made from the old template reports the missing type and signer tags by name", async () => {
    const dir = path.join(overrideRoot, WP07_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, WP07_FILE), OLD());
    const r = await checkTemplate("WP07");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const all = r.problems.join("\n");
    for (const tag of ["meetingType", "signer1Title", "signer1Name", "signer1Position", "signer2Title", "signer2Name", "signer2Position"]) {
      expect(all).toContain(`{${tag}}`);
    }
    await expect(Promise.resolve().then(async () => fillGenerated("WP07", await loadTemplate("WP07"), WP07.sample))).rejects.toMatchObject({
      problems: expect.arrayContaining([expect.stringContaining("{meetingType}")]),
    });
  });
});

describe("checkTemplate / loadTemplate with an override", () => {
  test("a removed tag is reported by name", async () => {
    override((xml) => xml.replace("{purpose}", ""));
    const r = await checkTemplate("WP07");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join("\n")).toContain("purpose");
  });

  test("an unknown tag is reported by name", async () => {
    override((xml) => xml.replace("{purpose}", "{purpose} {foo}"));
    const r = await checkTemplate("WP07");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems.join("\n")).toContain("foo");
      expect(r.problems.join("\n")).not.toContain("purpose");
    }
  });

  async function problemsWith(edit: (xml: string) => string): Promise<string[]> {
    override(edit);
    const r = await checkTemplate("WP07");
    if (r.ok) throw new Error("expected the check to fail");
    return r.problems;
  }

  test("an inner tag removed from its loop is reported with the loop", async () => {
    const problems = await problemsWith((xml) => xml.replace("{-w:p accomplished}{text}{/accomplished}", "{-w:p accomplished}{/accomplished}"));
    expect(problems).toEqual(["ไม่พบเครื่องหมาย {text} ในรายการ accomplished (สิ่งที่ดำเนินการแล้วเสร็จ)"]);
  });

  test("an inner tag moved outside its loop is reported as missing in the loop and outside it", async () => {
    // Out of the looped row (inside the same row it is still repeated with the row, so it stays inside the loop).
    const problems = await problemsWith((xml) => xml.replace("{role}{/attendees}", "{/attendees}").replace("{absentees}", "{absentees} {role}"));
    expect(problems).toEqual([
      "ไม่พบเครื่องหมาย {role} ในรายการ attendees (บทบาทในโครงการ)",
      "เครื่องหมาย {role} อยู่นอกรายการ attendees ต้องวางไว้ภายในรายการนั้น",
    ]);
  });

  test("a loop missing entirely is reported by name", async () => {
    const problems = await problemsWith((xml) => xml.replace("{-w:p issues}{text}{/issues}", ""));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^ไม่พบรายการซ้ำ issues /);
  });

  test("an unknown tag inside a loop is reported with the loop", async () => {
    const problems = await problemsWith((xml) => xml.replace("{name}", "{name}{nickname}"));
    expect(problems).toEqual(["เครื่องหมาย {nickname} ในรายการ attendees ไม่อยู่ในรายการของ WP07"]);
  });

  test("an unclosed tag is reported by name, not thrown", async () => {
    override((xml) => xml.replace("{purpose}", "{purpose"));
    const r = await checkTemplate("WP07");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join("\n")).toContain("purpose");
  });

  test("the override file is used before the shipped one", async () => {
    override((xml) => xml.replace("{purpose}", "{purpose}OVERRIDE"));
    expect((await loadTemplate("WP07")).equals(shipped())).toBe(false);
  });

  test("no template anywhere: Thai error naming the WP", async () => {
    process.env.TEMPLATES_DEFAULT_DIR = overrideRoot;
    await expect(loadTemplate("WP07")).rejects.toMatchObject({ problems: ["ไม่พบไฟล์ template ของ WP07"] });
    expect(await checkTemplate("WP07")).toEqual({ ok: false, problems: ["ไม่พบไฟล์ template ของ WP07"] });
  });
});

// ---------- meetingDocData ----------

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

function source(over: Partial<MeetingDocSource> = {}): MeetingDocSource {
  return {
    code: "MR-2569-03",
    status: "DRAFT",
    topic: "ติดตามความคืบหน้า",
    meetingDate: d("2026-12-15"),
    startTime: "09:30",
    endTime: "11:30",
    place: "ห้องประชุม 1",
    recorder: "สมหญิง",
    organizer: "สมชาย",
    purpose: "ทบทวนแผน",
    previous: null,
    previousNote: null,
    nextTopic: "ครั้งถัดไป",
    nextDate: d("2026-12-22"),
    nextStartTime: "13:00",
    nextEndTime: null,
    nextPlace: "Online",
    attendees: [],
    items: [],
    project: { name: "ระบบ A", code: "INT-2569-001" },
    type: "INTERNAL",
    signer1: null,
    signer2: null,
    ...over,
  };
}

const att = (order: number, fullName: string, present = true) => ({
  order,
  fullName,
  position: `ตำแหน่ง ${order}`,
  organization: null,
  projectRole: "ผู้จัดการโครงการ",
  present,
});

describe("meetingDocData", () => {
  test("header, info table and status boxes", () => {
    const data = meetingDocData(source());
    expect(data).toMatchObject({
      mrNo: "MR-2569-03",
      docDate: "15/12/2569",
      projectName: "ระบบ A",
      projectCode: "INT-2569-001",
      topic: "ติดตามความคืบหน้า",
      meetingDate: "15/12/2569",
      meetingTime: "09:30 – 11:30 น.",
      place: "ห้องประชุม 1",
      recorder: "สมหญิง",
      organizer: "สมชาย",
      purpose: "ทบทวนแผน",
      draftBox: "☑",
      approvedBox: "☐",
      nextTopic: "ครั้งถัดไป",
      nextDate: "22/12/2569",
      nextTime: "13:00 น.",
      nextPlace: "Online",
    });
    expect(meetingDocData(source({ status: "APPROVED" }))).toMatchObject({ draftBox: "☐", approvedBox: "☑" });
  });

  test("times: start only, none, end only", () => {
    expect(meetingDocData(source({ endTime: null })).meetingTime).toBe("09:30 น.");
    expect(meetingDocData(source({ startTime: null, endTime: null })).meetingTime).toBe("");
    expect(meetingDocData(source({ startTime: null })).meetingTime).toBe("– 11:30 น.");
    expect(meetingDocData(source({ nextStartTime: null, nextEndTime: null })).nextTime).toBe("");
  });

  test("present attendees in order numbered from 1; absentees joined by comma", () => {
    const data = meetingDocData(source({ attendees: [att(3, "ค"), att(1, "ก"), att(2, "ข", false), att(4, "ง", false)] }));
    expect(data.attendees).toEqual([
      { no: 1, name: "ก", position: "ตำแหน่ง 1", organization: "", role: "ผู้จัดการโครงการ" },
      { no: 2, name: "ค", position: "ตำแหน่ง 3", organization: "", role: "ผู้จัดการโครงการ" },
    ]);
    expect(data.absentees).toBe("ข, ง");
    expect(meetingDocData(source()).absentees).toBe("");
  });

  test("previous reference", () => {
    const previous = { code: "MR-2569-01", meetingDate: d("2026-12-15"), type: "INTERNAL" as const };
    expect(meetingDocData(source({ previous })).previousRef).toBe("MR-2569-01 วันที่ 15/12/2569");
    expect(meetingDocData(source({ previous, previousNote: "แก้ไขข้อ 2" })).previousRef).toBe("MR-2569-01 วันที่ 15/12/2569 – แก้ไขข้อ 2");
    expect(meetingDocData(source({ previousNote: "จากอีเมล" })).previousRef).toBe("จากอีเมล");
    expect(meetingDocData(source()).previousRef).toBe("ไม่มี");
    // a private previous meeting is never named: neutral text plus the note
    const hidden = { ...previous, type: "PRIVATE" as const };
    expect(meetingDocData(source({ previous: hidden })).previousRef).toBe("อ้างอิงการประชุมที่จำกัดผู้เห็น");
    expect(meetingDocData(source({ previous: hidden, previousNote: "ต่อเนื่อง" })).previousRef).toBe("อ้างอิงการประชุมที่จำกัดผู้เห็น – ต่อเนื่อง");
  });

  test("items by kind in order; open issues with owner, due and effective status", () => {
    const base = { ownerName: null, dueDate: null, status: "OPEN" as const, task: null };
    const data = meetingDocData(
      source({
        items: [
          { ...base, kind: "AGREEMENT", order: 1, text: "ตกลง" },
          { ...base, kind: "ACCOMPLISHED", order: 2, text: "เสร็จ 2" },
          { ...base, kind: "ACCOMPLISHED", order: 1, text: "เสร็จ 1" },
          { ...base, kind: "ISSUE", order: 1, text: "ประเด็น" },
          { ...base, kind: "OPEN_ISSUE", order: 2, text: "ค้างมีงาน", ownerName: "สมชาย", dueDate: d("2026-12-20"), task: { code: "T-012", status: "DOING" } },
          { ...base, kind: "OPEN_ISSUE", order: 1, text: "ปิดเอง", status: "CLOSED" },
          { ...base, kind: "OPEN_ISSUE", order: 3, text: "งานเสร็จ", status: "OPEN", task: { code: "T-013", status: "DONE" } },
        ],
      }),
    );
    expect(data.accomplished).toEqual([{ text: "เสร็จ 1" }, { text: "เสร็จ 2" }]);
    expect(data.issues).toEqual([{ text: "ประเด็น" }]);
    expect(data.agreements).toEqual([{ text: "ตกลง" }]);
    expect(data.openIssues).toEqual([
      { no: 1, text: "ปิดเอง", owner: "", due: "", status: "ปิดแล้ว" },
      { no: 2, text: "ค้างมีงาน", owner: "สมชาย", due: "20/12/2569", status: "ค้าง (T-012)" },
      { no: 3, text: "งานเสร็จ", owner: "", due: "", status: "ปิดแล้ว (T-013)" },
    ]);
  });

  test("null and missing values become empty strings, never 'undefined'", () => {
    const data = meetingDocData(
      source({ place: null, recorder: null, organizer: null, purpose: null, nextTopic: null, nextDate: null, nextPlace: null, nextStartTime: null }),
    );
    expect(JSON.stringify(data)).not.toContain("undefined");
    expect(data).toMatchObject({ place: "", recorder: "", organizer: "", purpose: "", nextTopic: "", nextDate: "", nextTime: "", nextPlace: "" });
  });

  test("meeting type in one word", () => {
    expect(meetingDocData(source({ type: "INTERNAL" })).meetingType).toBe("ภายใน");
    expect(meetingDocData(source({ type: "EXTERNAL" })).meetingType).toBe("ภายนอก");
    expect(meetingDocData(source({ type: "PRIVATE" })).meetingType).toBe("ส่วนตัว");
  });

  const NO_SIGNERS = {
    signer1Title: "ผู้แทนลูกค้า (Customer)",
    signer1Name: "......................................................",
    signer1Position: "ผู้แทนผู้ใช้งานหลัก (Customer)",
    signer2Title: "ผู้จัดการโครงการ (Project Manager)",
    signer2Name: "......................................................",
    signer2Position: "ผู้จัดการโครงการ (Project Manager)",
  };

  test("signers: none chosen gives today's text", () => {
    expect(meetingDocData(source())).toMatchObject(NO_SIGNERS);
  });

  test("signers: one chosen; title from role, else position, else ผู้ลงนาม; Latin titles get a space", () => {
    const one = meetingDocData(
      source({ signer2: { fullName: "สมชาย ใจดี", position: "หัวหน้าฝ่าย", organization: null, projectRole: "ผู้จัดการโครงการ" } }),
    );
    expect(one).toMatchObject({
      signer1Title: NO_SIGNERS.signer1Title,
      signer1Name: NO_SIGNERS.signer1Name,
      signer1Position: NO_SIGNERS.signer1Position,
      signer2Title: "ผู้จัดการโครงการ",
      signer2Name: "สมชาย ใจดี",
      signer2Position: "หัวหน้าฝ่าย",
    });
    const s = (over: object) =>
      meetingDocData(source({ signer1: { fullName: "ก", position: null, organization: null, projectRole: null, ...over } }));
    expect(s({ position: "ผู้อำนวยการ" }).signer1Title).toBe("ผู้อำนวยการ");
    expect(s({}).signer1Title).toBe("ผู้ลงนาม");
    expect(s({ position: "Project Sponsor" }).signer1Title).toBe(" Project Sponsor");
    expect(s({ organization: "บริษัท ข" }).signer1Position).toBe("บริษัท ข");
    expect(s({ position: "ผู้อำนวยการ", organization: "บริษัท ข" }).signer1Position).toBe("ผู้อำนวยการ — บริษัท ข");
    expect(s({}).signer1Position).toBe("......................................................");
  });

  test("one signer chosen: the empty slot keeps its default title unless it would repeat the chosen one", () => {
    const pmSigner = { fullName: "สมชาย ใจดี", position: "หัวหน้าฝ่าย", organization: null, projectRole: "ผู้จัดการโครงการ" };
    const generic = { title: "ผู้ลงนาม", name: "......................................................", position: "......................................................" };
    const a = meetingDocData(source({ signer1: pmSigner }));
    expect(a).toMatchObject({ signer1Title: "ผู้จัดการโครงการ", signer2Title: generic.title, signer2Name: generic.name, signer2Position: generic.position });
    // the customer default of slot 1 does not repeat a PM in slot 2
    const b = meetingDocData(source({ signer2: pmSigner }));
    expect(b).toMatchObject({ signer1Title: "ผู้แทนลูกค้า (Customer)", signer1Position: "ผู้แทนผู้ใช้งานหลัก (Customer)" });
    const customer = { fullName: "ลูกค้า ก", position: null, organization: "บริษัท ข", projectRole: "ผู้แทนลูกค้า" };
    expect(meetingDocData(source({ signer2: customer }))).toMatchObject({ signer1Title: "ผู้ลงนาม", signer1Position: generic.position });
    expect(meetingDocData(source({ signer1: customer }))).toMatchObject({ signer2Title: "ผู้จัดการโครงการ (Project Manager)" });
  });

  test("blank data: empty scalars, both boxes unticked, 3 empty rows per list", () => {
    const b = WP07.blank as Record<string, unknown>;
    expect(b.draftBox).toBe("☐");
    expect(b.approvedBox).toBe("☐");
    for (const k of ["mrNo", "docDate", "projectName", "topic", "purpose", "absentees", "previousRef", "nextTopic"]) expect(b[k]).toBe("");
    expect(b.attendees).toEqual([1, 2, 3].map((no) => ({ no, name: "", position: "", organization: "", role: "" })));
    expect(b.openIssues).toEqual([1, 2, 3].map((no) => ({ no, text: "", owner: "", due: "", status: "" })));
    for (const k of ["accomplished", "issues", "agreements"]) expect(b[k]).toEqual([{ text: "" }, { text: "" }, { text: "" }]);
  });
});
