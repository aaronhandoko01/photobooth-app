import { useEffect, useState } from "react";

type Row = { key: string; code: string; keyCode: number; repeat: boolean; t: string };

/** Open http://127.0.0.1:8000/#diag (dev: :5173) and press each clicker button to see what it sends. */
export default function Diagnostics() {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    document.body.classList.add("show-cursor");
    const on = (e: KeyboardEvent) => {
      e.preventDefault();
      setRows((r) =>
        [{ key: e.key, code: e.code, keyCode: e.keyCode, repeat: e.repeat, t: new Date().toLocaleTimeString() }, ...r].slice(0, 20),
      );
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  return (
    <div className="h-full overflow-auto bg-neutral-950 p-10 font-mono text-neutral-100">
      <h1 className="mb-2 text-3xl font-bold">Clicker diagnostics</h1>
      <p className="mb-6 text-neutral-400">
        Press each button on the clicker. Put the <b>key</b> values into <code>config.yaml → keys</code>.{" "}
        <a className="underline" href="/">Back to booth</a>
      </p>
      <table className="w-full text-left text-lg">
        <thead className="text-neutral-400">
          <tr><th>time</th><th>key</th><th>code</th><th>keyCode</th><th>repeat</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={i === 0 ? "text-emerald-400" : ""}>
              <td>{r.t}</td><td>{JSON.stringify(r.key)}</td><td>{r.code}</td><td>{r.keyCode}</td><td>{String(r.repeat)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
