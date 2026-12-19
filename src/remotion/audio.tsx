import { Html5Audio, interpolate, Sequence, useVideoConfig } from "remotion";
import { BGM_TRACKS, dbToGain, SFX, type BgmId } from "@/lib/audio-library";
import type { EditPlan } from "@/lib/schemas/edit-plan";

/**
 * BGM と効果音（S3b）。BGM は声がある間（テロップが出ている間）だけ小さくする（ダッキング）。
 * 声そのもののノイズ除去・音量そろえは、プレビュー作成時に済ませている。
 */
const DUCK = 0.35; // 声の間は約 -9dB
const RAMP = 0.25; // 下げ上げにかける秒

export function speechRanges(plan: EditPlan): [number, number][] {
  const out: [number, number][] = [];
  for (const c of [...plan.captions].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && c.start - last[1] < 0.6) last[1] = Math.max(last[1], c.end);
    else out.push([c.start, c.end]);
  }
  return out;
}

/** 時刻 t の BGM の音量（0〜1） */
export function bgmVolumeAt(t: number, base: number, ranges: [number, number][], ducking: boolean, totalSec: number): number {
  let v = base;
  if (ducking) {
    let duck = 0;
    for (const [s, e] of ranges) {
      if (t < s - RAMP || t > e + RAMP) continue;
      duck = Math.max(duck, interpolate(t, [s - RAMP, s, e, e + RAMP], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
    }
    v *= 1 - (1 - DUCK) * duck;
  }
  // 最初と最後はふわっと
  return v * interpolate(t, [0, 0.5, totalSec - 1.2, totalSec], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
}

export function AudioLayer({ plan, totalFrames }: { plan: EditPlan; totalFrames: number }) {
  const { fps } = useVideoConfig();
  const { bgm, bgm_gain, ducking, sfx } = plan.audio;
  const track = bgm && bgm in BGM_TRACKS ? BGM_TRACKS[bgm as BgmId] : null;
  const ranges = speechRanges(plan);
  const base = dbToGain(bgm_gain);
  const totalSec = totalFrames / fps;
  return (
    <>
      {track && (
        <Html5Audio src={track.file} loop volume={(f) => bgmVolumeAt(f / fps, base, ranges, ducking, totalSec)} />
      )}
      {sfx.map((x, i) => (
        <Sequence key={i} from={Math.round(x.at * fps)} durationInFrames={Math.round(1.5 * fps)} layout="none">
          <Html5Audio src={SFX[x.name]} volume={dbToGain(x.gain)} />
        </Sequence>
      ))}
    </>
  );
}
