import type { CSSProperties, ReactNode } from "react";
import { FitToWidth } from "./FilePreview";
import {
  HTE_FORM,
  type FormContext,
  type FormCriterion,
  type FormDetails,
  type TaskLine,
} from "./officialForms";

/**
 * The two official UM forms drawn as the printed sheet (long bond paper), for viewing and for filling in:
 *   F-13050-010 Rev. #5 Individual Practicum Evaluation (HTE supervisor rates the intern)
 *   F-13050-026 Rev. #5 Host Training Establishment (HTE) Evaluation (intern / coordinator rates the company)
 * The exported PDF (EvaluationController::pdf, resources/views/evaluations/form.blade.php) uses the same layout.
 */
const INK = "#0b2a6b";
const serif = { fontFamily: '"Times New Roman", Times, serif' } as const;

function Seal({ size }: { size: number }) {
  return (
    <div style={{ textAlign: "center" }}>
      <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
        <img src="/images/brand/umtc-seal-128.png" alt="" style={{ width: size, height: size }} />
        <span style={{ ...serif, fontSize: 52, fontWeight: 700, letterSpacing: -1, lineHeight: 1 }}>
          UM
        </span>
      </div>
      <div style={{ ...serif, fontSize: 9.5, fontWeight: 700 }}>The University of Mindanao</div>
    </div>
  );
}

/** A blank on the form: underlined, filled in "ink" when it has a value; an input when editing. */
function Blank({
  value,
  edit,
  onChange,
  label,
  align = "left",
  type = "text",
  style,
}: {
  value: string;
  edit?: boolean;
  onChange?: (value: string) => void;
  label: string;
  align?: "left" | "center";
  type?: "text" | "number";
  style?: CSSProperties;
}) {
  const box: CSSProperties = {
    flex: 1,
    minWidth: 0,
    borderBottom: "1px solid #111",
    color: INK,
    fontSize: 13,
    padding: "0 4px",
    textAlign: align,
    minHeight: 19,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    ...style,
  };
  if (edit && onChange) {
    return (
      <input
        aria-label={label}
        type={type}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "0.5" : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{ ...box, background: "#f4f7ff", outline: "none", fontFamily: "inherit" }}
        className="focus:ring-2 focus:ring-brand"
      />
    );
  }
  return <span style={box}>{value || " "}</span>;
}

function Line({ children, gap = 12 }: { children: ReactNode; gap?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 6, marginBottom: gap }}>
      {children}
    </div>
  );
}

const Label = ({ children }: { children: ReactNode }) => (
  <span style={{ whiteSpace: "nowrap" }}>{children}</span>
);

/** The 1 to 5 rating written on F-13050-010 ("Rate:" boxes and Section I lines). */
function RateInput({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      style={{
        color: INK,
        background: "#f4f7ff",
        border: "1px solid #9aa8c7",
        borderRadius: 3,
        fontSize: 13,
        padding: "0 2px",
        height: 22,
      }}
    >
      <option value="">–</option>
      {[5, 4, 3, 2, 1].map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
}

const shown = (value: string | undefined) =>
  value === undefined || value === "" ? "" : String(Number(value));

export type OfficialFormProps = {
  code: string;
  criteria: FormCriterion[];
  context: FormContext;
  evaluatorName: string;
  details: FormDetails;
  scores: Record<number, string>;
  comments: string;
  synthetic?: boolean;
  /** When given, the blanks and ratings can be filled in. */
  onChange?: (change: {
    details?: FormDetails;
    scores?: Record<number, string>;
    comments?: string;
  }) => void;
};

/** The sheet, shrunk to the width of the window so the whole page is always visible. */
export function OfficialEvaluationForm(props: OfficialFormProps) {
  return (
    <FitToWidth className="rounded-lg border border-border bg-neutral-200/70 p-3">
      <div
        style={{
          width: 816,
          minHeight: 1248,
          background: "#fff",
          color: "#111",
          fontFamily: "Arial, Helvetica, sans-serif",
          fontSize: 14,
          padding: "52px 58px 40px",
          boxShadow: "0 1px 4px rgba(0,0,0,.25)",
          margin: "0 auto",
          position: "relative",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {props.code === HTE_FORM ? <HteForm {...props} /> : <StudentForm {...props} />}
        {props.synthetic && (
          <div
            style={{ position: "absolute", right: 58, bottom: 14, fontSize: 10, color: "#8a1c1c" }}
          >
            InternMatch test data - not an official record
          </div>
        )}
      </div>
    </FitToWidth>
  );
}

/* ------------------------------ F-13050-026 ------------------------------ */

const HTE_GROUPS: [string, string][] = [
  ["The Supervisor", "The Supervisor"],
  ["Facilities", "The company OJT Designated Facilities/Laboratories/Offices/work stations"],
  ["The Company", "The Company"],
];

function HteForm({
  criteria,
  context,
  evaluatorName,
  details,
  scores,
  comments,
  onChange,
}: OfficialFormProps) {
  const edit = Boolean(onChange);
  const set = (key: keyof FormDetails) => (value: string) =>
    onChange?.({ details: { ...details, [key]: value } });
  const cell: CSSProperties = { border: "1px solid #111", padding: "2px 6px", fontSize: 13.5 };
  const num: CSSProperties = { ...cell, width: 46, textAlign: "center", padding: 0 };
  return (
    <>
      <div style={{ display: "flex", alignItems: "stretch" }}>
        <div style={{ width: "30%", paddingTop: 4 }}>
          <Seal size={64} />
        </div>
        <div style={{ borderLeft: "2px solid #111", paddingLeft: 14 }}>
          <div style={{ ...serif, fontSize: 30, fontWeight: 700, letterSpacing: 0.5 }}>
            ACADEMIC AFFAIRS OFFICE
          </div>
          <div style={{ fontSize: 15 }}>
            [ &nbsp;] Main &nbsp;&nbsp; [✓] Branch{" "}
            <span style={{ borderBottom: "1px solid #111", padding: "0 40px 0 6px", color: INK }}>
              {context.branch}
            </span>
          </div>
          <div style={{ fontSize: 15.5, fontWeight: 700, marginTop: 8, letterSpacing: 0.3 }}>
            HOST TRAINING ESTABLISHMENT (HTE) EVALUATION
          </div>
          <div style={{ fontSize: 14 }}>(By Students &amp; Coordinator)</div>
        </div>
      </div>
      <div style={{ borderTop: "4px double #111", margin: "10px 0 18px" }} />

      <Line>
        <Label>Name of Student-Trainee/Coordinator:</Label>
        <Blank label="Name of Student-Trainee/Coordinator" value={evaluatorName} />
      </Line>
      <Line>
        <Label>Subject:</Label>
        <Blank
          label="Subject"
          value={details.subject}
          edit={edit}
          onChange={set("subject")}
          style={{ flex: 0.8 }}
        />
        <Label>Program:</Label>
        <Blank label="Program" value={context.program_code} style={{ flex: 1.1 }} />
        <Label>College:</Label>
        <Blank label="College" value={context.college} style={{ flex: 2.2 }} />
      </Line>
      <Line>
        <Label>
          Name of Host Training Establishment <i>(HTE)</i>:
        </Label>
        <Blank label="Name of Host Training Establishment" value={context.hte_name} />
      </Line>
      <Line>
        <Label>Address of HTE:</Label>
        <Blank label="Address of HTE" value={context.hte_address} />
      </Line>
      <Line>
        <Label>Company Department:</Label>
        <Blank
          label="Company Department"
          value={details.company_department}
          edit={edit}
          onChange={set("company_department")}
        />
      </Line>
      <Line gap={4}>
        <Label>
          Duration of Training <i>(Inclusive Dates)</i>:
        </Label>
        <Blank
          label="Duration of Training"
          value={details.duration}
          edit={edit}
          onChange={set("duration")}
          style={{ flex: 2.2 }}
        />
        <Label>No. of Hours:</Label>
        <Blank label="No. of Hours" value={details.hours} edit={edit} onChange={set("hours")} />
      </Line>
      <div style={{ borderTop: "2px solid #111", margin: "12px 0 10px" }} />
      <p style={{ fontStyle: "italic", fontSize: 13.5, margin: "0 0 14px" }}>
        Direction: Check the column corresponding to your choice/response. Please do not leave any
        item unanswered.
      </p>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontStyle: "italic",
          fontSize: 13.5,
          marginBottom: 8,
          padding: "0 14px",
        }}
      >
        <span>5 - Very Strongly Agree</span>
        <span>4 - Strongly Agree</span>
        <span>3 - Neither Agree nor Disagree</span>
        <span>2 - Disagree</span>
        <span>1 - Strongly Disagree</span>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", border: "2px solid #111" }}>
        <tbody>
          {HTE_GROUPS.map(([key, heading]) => (
            <HteGroup
              key={key}
              heading={heading}
              items={criteria.filter((item) => item.name.startsWith(`${key} `))}
              prefix={key}
              scores={scores}
              cell={cell}
              num={num}
              onRate={
                onChange
                  ? (id, value) => onChange({ scores: { ...scores, [id]: value } })
                  : undefined
              }
            />
          ))}
        </tbody>
      </table>
      <div style={{ margin: "18px 0 4px" }}>Comments/Suggestions/Recommendations:</div>
      <CommentLines
        value={comments}
        lines={6}
        indent={18}
        edit={edit}
        onChange={(value) => onChange?.({ comments: value })}
      />
      <div style={{ marginTop: "auto", paddingTop: 24 }}>
        <div style={{ borderTop: "4px double #111", marginBottom: 6 }} />
        <span style={{ fontSize: 11.5 }}>F-13050-026/ Rev. #5/ Effectivity: July 23, 2021</span>
      </div>
    </>
  );
}

function HteGroup({
  heading,
  items,
  prefix,
  scores,
  cell,
  num,
  onRate,
}: {
  heading: string;
  items: FormCriterion[];
  prefix: string;
  scores: Record<number, string>;
  cell: CSSProperties;
  num: CSSProperties;
  onRate: ((id: number, value: string) => void) | undefined;
}) {
  return (
    <>
      <tr>
        <td style={{ ...cell, fontWeight: 700 }}>{heading}</td>
        {[5, 4, 3, 2, 1].map((value) => (
          <td key={value} style={{ ...num, fontWeight: 700 }}>
            {value}
          </td>
        ))}
      </tr>
      {items.map((item) => {
        const text = item.name.slice(prefix.length + 1);
        const [main = text, values] = text.split(" - Excellence;");
        const chosen = Math.round(Number(scores[item.id] ?? 0));
        return (
          <tr key={item.id}>
            <td style={{ ...cell, paddingLeft: 38, textIndent: -18 }}>
              {main}
              {values !== undefined && (
                <i style={{ display: "block", paddingLeft: 18 }}>- Excellence;{values}</i>
              )}
            </td>
            {[5, 4, 3, 2, 1].map((value) =>
              onRate ? (
                <td key={value} style={num}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={chosen === value}
                    aria-label={`${main.trim()}: ${value}`}
                    onClick={() => onRate(item.id, String(value))}
                    style={{
                      width: "100%",
                      height: 22,
                      background: chosen === value ? "#e6ecff" : "transparent",
                      color: INK,
                      fontSize: 16,
                      cursor: "pointer",
                    }}
                  >
                    {chosen === value ? "✓" : ""}
                  </button>
                </td>
              ) : (
                <td key={value} style={{ ...num, color: INK, fontSize: 16 }}>
                  {chosen === value ? "✓" : ""}
                </td>
              ),
            )}
          </tr>
        );
      })}
    </>
  );
}

function CommentLines({
  value,
  lines,
  indent,
  edit,
  onChange,
}: {
  value: string;
  lines: number;
  indent: number;
  edit: boolean;
  onChange: (value: string) => void;
}) {
  const ruled: CSSProperties = {
    marginLeft: indent,
    lineHeight: "26px",
    backgroundImage: "linear-gradient(to bottom, transparent 25px, #111 25px, #111 26px)",
    backgroundSize: "100% 26px",
    minHeight: lines * 26,
    color: INK,
    fontSize: 13.5,
    padding: "0 4px",
    whiteSpace: "pre-wrap",
  };
  if (edit) {
    return (
      <textarea
        aria-label="Comments"
        value={value}
        maxLength={10000}
        onChange={(event) => onChange(event.target.value)}
        rows={lines}
        style={{
          ...ruled,
          width: `calc(100% - ${indent}px)`,
          resize: "vertical",
          backgroundColor: "#f4f7ff",
          outline: "none",
          fontFamily: "inherit",
        }}
      />
    );
  }
  return <div style={ruled}>{value}</div>;
}

/* ------------------------------ F-13050-010 ------------------------------ */

function parts(name: string) {
  const match = name.match(/^(III|II|I)\. ([^:]+): (.*)$/);
  return { title: match?.[2] ?? name, detail: match?.[3] ?? "" };
}

function StudentForm({
  criteria,
  context,
  details,
  scores,
  comments,
  onChange,
}: OfficialFormProps) {
  const edit = Boolean(onChange);
  const set = (key: keyof FormDetails) => (value: string) =>
    onChange?.({ details: { ...details, [key]: value } });
  const general = criteria.filter((item) => item.name.startsWith("II. "));
  const values = criteria.filter((item) => item.name.startsWith("III. "));
  const sectionOne = criteria.find((item) => item.name.startsWith("I. "));
  const setTask = (index: number, key: keyof TaskLine, value: string) => {
    const tasks = details.tasks.map((line, i) => (i === index ? { ...line, [key]: value } : line));
    const rated = tasks.map((line) => Number(line.rating)).filter((n) => n > 0);
    const next: { details: FormDetails; scores?: Record<number, string> } = {
      details: { ...details, tasks },
    };
    // Section I's rating is the average of the ratings on its task lines.
    if (sectionOne && rated.length > 0) {
      const mean = rated.reduce((sum, n) => sum + n, 0) / rated.length;
      next.scores = { ...scores, [sectionOne.id]: String(Math.round(mean * 100) / 100) };
    }
    onChange?.(next);
  };
  const rate = (id: number) => (value: string) =>
    onChange?.({ scores: { ...scores, [id]: value } });
  const box: CSSProperties = { border: "2px solid #111" };
  const grid: CSSProperties = {
    border: "1px solid #111",
    textAlign: "center",
    verticalAlign: "top",
    padding: "4px 5px",
  };
  const anyTask = details.tasks.some((line) => line.task || line.hours || line.rating);
  return (
    <>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <div style={{ ...box, width: "31%", padding: "8px 4px 4px" }}>
          <Seal size={62} />
        </div>
        <div style={{ ...box, flex: 1, textAlign: "center" }}>
          <div
            style={{
              ...serif,
              fontSize: 34,
              fontWeight: 700,
              letterSpacing: -0.5,
              transform: "scaleX(0.82)",
              paddingTop: 6,
              lineHeight: 1.1,
            }}
          >
            ACADEMIC AFFAIRS OFFICE
          </div>
          <div style={{ fontSize: 15, paddingBottom: 4 }}>
            [ &nbsp;] Main &nbsp;&nbsp; [✓] Branch{" "}
            <span style={{ borderBottom: "1px solid #111", padding: "0 40px 0 6px", color: INK }}>
              {context.branch}
            </span>
          </div>
          <div
            style={{ borderTop: "2px solid #111", fontWeight: 700, fontSize: 14, padding: "4px 0" }}
          >
            INDIVIDUAL PRACTICUM EVALUATION
          </div>
        </div>
      </div>

      <div style={{ ...box, padding: "14px 18px 12px", flex: 1 }}>
        <Line>
          <Label>Name:</Label>
          <Blank label="Name" value={context.student_name} style={{ flex: 2.2 }} />
          <Label>College:</Label>
          <Blank label="College" value={context.college} style={{ flex: 1.6 }} />
          <Label>Program:</Label>
          <Blank label="Program" value={context.program_code} style={{ flex: 0.8 }} />
        </Line>
        <Line>
          <Label>Course:</Label>
          <Blank
            label="Course"
            value={details.course}
            edit={edit}
            onChange={set("course")}
            style={{ flex: 2 }}
          />
          <Label>Semester:</Label>
          <Blank
            label="Semester"
            value={details.semester}
            edit={edit}
            onChange={set("semester")}
            style={{ flex: 1.2 }}
          />
          <Label>School Year:</Label>
          <Blank
            label="School Year"
            value={details.school_year}
            edit={edit}
            onChange={set("school_year")}
          />
        </Line>
        <Line gap={6}>
          <Label>Host Training Establishment (HTE):</Label>
          <Blank label="Host Training Establishment" value={context.hte_name} style={{ flex: 2 }} />
          <Label>Department:</Label>
          <Blank
            label="Department"
            value={details.department}
            edit={edit}
            onChange={set("department")}
          />
        </Line>
        <div style={{ borderTop: "2px solid #111", margin: "8px 0 10px" }} />
        <div style={{ fontSize: 12.5 }}>
          Rating Scale: &nbsp;
          <i>
            5 - Very High Competent &nbsp; 4 - Highly Competent &nbsp; 3 - Moderately Competent
            &nbsp; 2 - Less Competent &nbsp; 1 - Not Yet Competent
          </i>
        </div>

        <div style={{ fontWeight: 700, fontSize: 15, margin: "12px 0 2px" }}>
          I. &nbsp;CAREER-SPECIFIC COMPETENCIES
        </div>
        <div style={{ display: "flex", fontSize: 12.5, paddingRight: 8 }}>
          <span style={{ flex: 1 }} />
          <span style={{ width: 120, textAlign: "center" }}>No. of Hours</span>
          <span style={{ width: 140, textAlign: "center" }}>Evaluation Rating</span>
        </div>
        {details.tasks.map((line, index) => (
          <div
            key={index}
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: 8,
              marginTop: 7,
              paddingLeft: 22,
            }}
          >
            <span style={{ width: 18 }}>{index + 1}.</span>
            <Blank
              label={`Task ${index + 1}`}
              value={line.task}
              edit={edit}
              onChange={(v) => setTask(index, "task", v)}
            />
            <span style={{ width: 104, display: "flex", margin: "0 8px" }}>
              <Blank
                label={`Task ${index + 1} hours`}
                type="number"
                align="center"
                value={shown(line.hours)}
                edit={edit}
                onChange={(v) => setTask(index, "hours", v)}
              />
            </span>
            <span
              style={{ width: 124, display: "flex", justifyContent: "center", margin: "0 8px" }}
            >
              {edit ? (
                <RateInput
                  label={`Task ${index + 1} rating`}
                  value={line.rating}
                  onChange={(v) => setTask(index, "rating", v)}
                />
              ) : (
                <Blank
                  label={`Task ${index + 1} rating`}
                  align="center"
                  value={shown(line.rating)}
                />
              )}
            </span>
          </div>
        ))}
        {!anyTask && sectionOne && scores[sectionOne.id] && (
          <div style={{ fontSize: 12, color: INK, margin: "4px 0 0 48px" }}>
            Rating for Section I: {shown(scores[sectionOne.id])}
          </div>
        )}
        {edit && sectionOne && !anyTask && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              margin: "6px 0 0 48px",
              fontSize: 12.5,
            }}
          >
            Or one rating for the whole section:
            <RateInput
              label="Section I rating"
              value={shown(scores[sectionOne.id])}
              onChange={rate(sectionOne.id)}
            />
          </div>
        )}

        <div style={{ fontWeight: 700, fontSize: 15, margin: "16px 0 4px" }}>
          II. &nbsp;GENERAL COMPETENCIES
        </div>
        <table
          style={{
            width: "97%",
            marginLeft: "3%",
            borderCollapse: "collapse",
            border: "2px solid #111",
          }}
        >
          <tbody>
            <tr>
              {general.map((item) => (
                <td
                  key={item.id}
                  style={{
                    ...grid,
                    fontWeight: 700,
                    fontSize: 13.5,
                    verticalAlign: "middle",
                    height: 40,
                  }}
                >
                  {parts(item.name).title}
                </td>
              ))}
            </tr>
            <tr>
              {general.map((item) => (
                <td
                  key={item.id}
                  style={{
                    ...grid,
                    fontStyle: "italic",
                    fontSize: 12.5,
                    lineHeight: 1.35,
                    height: 150,
                    width: `${100 / general.length}%`,
                  }}
                >
                  {parts(item.name).detail}
                </td>
              ))}
            </tr>
            <tr>
              {general.map((item) => (
                <RateCell
                  key={item.id}
                  style={grid}
                  value={scores[item.id]}
                  label={`${parts(item.name).title} rating`}
                  onChange={edit ? rate(item.id) : undefined}
                />
              ))}
            </tr>
          </tbody>
        </table>

        <div style={{ fontWeight: 700, fontSize: 15, margin: "16px 0 4px" }}>
          III. &nbsp;DEMONSTRATION OF UNIVERSITY CORE VALUES
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", border: "2px solid #111" }}>
          <tbody>
            <tr>
              {values.map((item) => {
                const title = parts(item.name).title.match(/^(.*?) \((.*)\)$/);
                return (
                  <td key={item.id} style={{ ...grid, fontSize: 13.5, verticalAlign: "middle" }}>
                    <b>{title?.[1] ?? parts(item.name).title}</b>
                    <br />({title?.[2] ?? ""})
                  </td>
                );
              })}
            </tr>
            <tr>
              {values.map((item) => (
                <td
                  key={item.id}
                  style={{
                    ...grid,
                    textAlign: "left",
                    fontStyle: "italic",
                    fontSize: 12.5,
                    lineHeight: 1.35,
                    height: 150,
                    width: `${100 / values.length}%`,
                  }}
                >
                  {parts(item.name).detail}
                </td>
              ))}
            </tr>
            <tr>
              {values.map((item) => (
                <RateCell
                  key={item.id}
                  style={grid}
                  value={scores[item.id]}
                  label={`${parts(item.name).title} rating`}
                  onChange={edit ? rate(item.id) : undefined}
                />
              ))}
            </tr>
          </tbody>
        </table>

        <div style={{ display: "flex", gap: 14, marginTop: 22 }}>
          <b style={{ width: 96, paddingTop: 2 }}>COMMENTS:</b>
          <div style={{ flex: 1 }}>
            <CommentLines
              value={comments}
              lines={2}
              indent={0}
              edit={edit}
              onChange={(value) => onChange?.({ comments: value })}
            />
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "flex-start", gap: 8, marginTop: 4 }}>
          <span style={{ whiteSpace: "nowrap", paddingTop: 50 }}>HTE Supervisor:</span>
          <div style={{ flex: 1, textAlign: "center" }}>
            <SignatureMark by={details.supervisor_signed_by} at={details.supervisor_signed_at} />
            <div style={{ display: "flex" }}>
              <Blank
                label="HTE Supervisor"
                align="center"
                value={details.hte_supervisor}
                edit={edit}
                onChange={set("hte_supervisor")}
              />
            </div>
            <div style={{ fontSize: 12.5 }}>(Signature Above Printed Name)</div>
            {edit && (
              <div style={{ fontSize: 11.5, color: "#555", marginTop: 4 }}>
                Your saved signature is added when you submit.
              </div>
            )}
          </div>
          <span style={{ whiteSpace: "nowrap", paddingTop: 50, marginLeft: 16 }}>
            UM OJT Coordinator:
          </span>
          <div style={{ flex: 1, textAlign: "center" }}>
            <SignatureMark by={details.coordinator_signed_by} at={details.coordinator_signed_at} />
            <div style={{ display: "flex" }}>
              <Blank
                label="UM OJT Coordinator"
                align="center"
                value={details.coordinator}
                edit={edit}
                onChange={set("coordinator")}
              />
            </div>
            <div style={{ fontSize: 12.5 }}>(Signature Above Printed Name)</div>
          </div>
        </div>
      </div>
      <div style={{ fontSize: 11.5, marginTop: 6 }}>
        F-13050-010/ Rev. #5/ Effectivity: February 5, 2025
      </div>
    </>
  );
}

/**
 * Above the name line: who signed and when. The signature image itself is private and appears only in the
 * generated PDF, never on screen.
 */
function SignatureMark({ by, at }: { by: string | undefined; at: string | undefined }) {
  return (
    <div style={{ height: 46, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      {by && (
        <span
          style={{
            fontSize: 11,
            color: "#1d7a46",
            border: "1px solid #1d7a46",
            borderRadius: 4,
            padding: "1px 6px",
            marginBottom: 2,
          }}
        >
          Signed electronically
          {at
            ? ` · ${new Date(at).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}`
            : ""}
        </span>
      )}
    </div>
  );
}

function RateCell({
  style,
  value,
  label,
  onChange,
}: {
  style: CSSProperties;
  value: string | undefined;
  label: string;
  onChange: ((value: string) => void) | undefined;
}) {
  return (
    <td
      style={{
        ...style,
        textAlign: "left",
        fontStyle: "italic",
        fontWeight: 700,
        fontSize: 13.5,
        height: 34,
        verticalAlign: "middle",
      }}
    >
      Rate:{" "}
      {onChange ? (
        <RateInput label={label} value={shown(value)} onChange={onChange} />
      ) : (
        <span style={{ color: INK, fontStyle: "normal" }}>{shown(value)}</span>
      )}
    </td>
  );
}
