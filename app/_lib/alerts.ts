import Swal from "sweetalert2";
import "sweetalert2/dist/sweetalert2.min.css";
import { errorOf } from "./api";

let activeKey: string | null = null;

function themeColors() {
  const dark = typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  return dark
    ? { background: "#141922", color: "#e8ecf3", confirmButtonColor: "#dc2626" }
    : { background: "#ffffff", color: "#131820", confirmButtonColor: "#dc2626" };
}

/** Modal error alert — dedupes identical messages while one is open. */
export async function showErrorAlert(error: unknown) {
  const info = errorOf(error);
  const key = `${info.code}|${info.message}|${info.status}`;
  if (activeKey === key) return;
  activeKey = key;

  const theme = themeColors();
  try {
    await Swal.fire({
      icon: "error",
      title: "Error",
      text: info.message,
      footer: info.code,
      confirmButtonText: "OK",
      confirmButtonColor: theme.confirmButtonColor,
      background: theme.background,
      color: theme.color,
      heightAuto: false,
    });
  } finally {
    if (activeKey === key) activeKey = null;
  }
}
