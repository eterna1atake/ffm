"use client";

import { useEffect, useRef, useState } from "react";
import { showErrorAlert } from "../_lib/alerts";
import { Button, Field, inputClass } from "./ui";

type Props = {
  onScan: (value: string) => void | Promise<void>;
  label?: string;
  busy?: boolean;
  /** Shown under the manual field, e.g. the expected location. */
  hint?: string;
};

/**
 * Camera scan with a manual fallback.
 *
 * The fallback is not a nicety: warehouse cameras fail on dusty labels and cold
 * storage fogs lenses, and an operator who cannot type the code in is stuck. The
 * `@zxing/browser` decoder is imported lazily so the page still works — and still
 * builds — where no camera exists.
 */
export function QrScanner({ onScan, label = "Scan location QR", busy, hint }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [manual, setManual] = useState("");

  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;

    (async () => {
      try {
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const reader = new BrowserQRCodeReader();
        const controls = await reader.decodeFromVideoDevice(undefined, videoRef.current!, (result) => {
          if (!result || cancelled) return;
          cancelled = true;
          controls.stop();
          setCameraOn(false);
          void onScan(result.getText());
        });
        controlsRef.current = controls;
      } catch (error) {
        setCameraOn(false);
        void showErrorAlert(error instanceof Error ? error : new Error("Camera unavailable. Enter the code below."));
      }
    })();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [cameraOn, onScan]);

  return (
    <div className="space-y-3">
      {cameraOn ? (
        <div className="space-y-2">
          <video ref={videoRef} className="aspect-video w-full rounded-lg bg-black object-cover" muted playsInline />
          <Button variant="secondary" full onClick={() => setCameraOn(false)}>
            Stop camera
          </Button>
        </div>
      ) : (
        <Button variant="secondary" full onClick={() => setCameraOn(true)} disabled={busy}>
          📷 {label}
        </Button>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!manual.trim()) return;
          void onScan(manual.trim());
          setManual("");
        }}
        className="space-y-2"
      >
        <Field label="Or enter the code" hint={hint}>
          <input
            className={`${inputClass} font-mono`}
            placeholder="WMS|V1|LOCATION|SKU|CNT-01|ZA"
            value={manual}
            onChange={(event) => setManual(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Button type="submit" full loading={busy} disabled={!manual.trim()}>
          {busy ? "Working…" : "Submit code"}
        </Button>
      </form>
    </div>
  );
}
