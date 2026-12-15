// FR-6.14 어안(Fisheye) 카메라 Dewarp -- DOM 없는 순수 로직 (tests/unit/fisheye-dewarp.test.js 대상).
//
//  1. attributes.cgi 의 Image/Support/FisheyeLens 로 어안 카메라인지 판별한다.
//  2. image.cgi?msubmenu=fisheyelens&action=view 응답(LensModel/CameraPosition)을 파싱한다.
//  3. system.cgi deviceinfo 의 Model 로 렌즈 표(FISHEYE_LENS_PROFILES)에서 화각/투영 방식을 찾는다.
//     SUNAPI 자체는 화각/투영 방식을 주지 않는다(LensModel 은 의미가 공개되지 않은 코드값) --
//     그래서 표에 없는 모델은 패키지 기본값(등거리 170°)을 쓰고 "unverified" 로 표시한다.
//     표에는 출처를 확인한 모델만 넣는다 (추측값 금지).
//  4. 재생 프레임에서 어안 영상 원(image circle)의 중심/반지름을 찾는다 (최소제곱 원 맞춤).
//     @melchi45/rtsp-over-websocket 의 FisheyeMeshGenerator 는 원이 정사각형 프레임 정중앙에
//     프레임을 꽉 채운다고 가정하므로, 측정값이 그와 다르면 경고만 한다.

export type FisheyeProjection = 'equidistant' | 'stereographic' | 'equisolid' | 'orthographic';
export type FisheyeMount = 'ceiling' | 'wall' | 'ground';

export interface FisheyeLensProfile {
  /** 영상 원 전체의 화각(도). */
  fov: number;
  projection: FisheyeProjection;
  /** true = 출처가 확인된 표 항목, false = 표에 없어 기본값을 쓴 경우. */
  verified: boolean;
  /** 표 항목의 출처 (verified 일 때만). */
  source?: string;
}

/** 패키지(@melchi45/rtsp-over-websocket fishEyeMesh.ts)의 기본 렌즈 -- 표에 없는 모델에 쓴다. */
export const DEFAULT_LENS: FisheyeLensProfile = { fov: 170, projection: 'equidistant', verified: false };

/**
 * 모델명 -> 렌즈. 출처를 확인한 항목만 넣는다. 새 모델은 데이터시트/제품 페이지로 화각과
 * 투영 방식(stereographic/equidistant/...)을 둘 다 확인한 뒤 추가할 것.
 */
export const FISHEYE_LENS_PROFILES: Readonly<Record<string, Omit<FisheyeLensProfile, 'verified'>>> = {
  'XNF-A8014R': {
    fov: 185,
    projection: 'stereographic',
    source: 'Hanwha Vision XNF-A8014R product page: 185° H/V/D, 1.76mm fixed stereographic lens',
  },
};

/** deviceinfo 의 Model 로 렌즈를 찾는다 (대소문자/앞뒤 공백 무시). */
export function resolveLensProfile(model: unknown): FisheyeLensProfile {
  if (typeof model === 'string') {
    const key = model.trim().toUpperCase();
    const hit = FISHEYE_LENS_PROFILES[key];
    if (hit) {
      return { ...hit, verified: true };
    }
  }
  return { ...DEFAULT_LENS };
}

function isTrue(value: unknown): boolean {
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

/**
 * attributes.cgi 응답(원본 XML 문자열 또는 JSON 객체)에서 FisheyeLens 지원 여부.
 * XML: <group name="Image"> ... <category name="Support"> ... <attribute name="FisheyeLens" ... value="True"/>
 * (실제 XNF-A8014R 응답으로 확인). JSON: 최상위 `FisheyeLens` 또는 Image.Support.FisheyeLens.
 */
export function detectFisheyeSupport(attributes: unknown): boolean {
  if (typeof attributes === 'string') {
    const imageGroup = /<group\s+name="Image"[^>]*>([\s\S]*?)<\/group>/i.exec(attributes);
    const scope = imageGroup ? imageGroup[1] : attributes;
    const m = /<attribute\s+name="FisheyeLens"[^>]*\bvalue="([^"]*)"/i.exec(scope);
    return m !== null && isTrue(m[1]);
  }
  if (typeof attributes === 'object' && attributes !== null) {
    const record = attributes as Record<string, any>;
    if ('FisheyeLens' in record) {
      return isTrue(record.FisheyeLens);
    }
    const nested = record.Image?.Support?.FisheyeLens;
    return isTrue(nested);
  }
  return false;
}

export interface FisheyeLensView {
  lensModel?: string;
  cameraPosition?: string;
}

/**
 * image.cgi?msubmenu=fisheyelens&action=view 응답 파싱. 텍스트(`Channel.0.LensModel=AL1` 줄 단위,
 * 실제 XNF-A8014R 응답으로 확인) 또는 JSON(`{ FisheyeLens: [{ LensModel, CameraPosition }] }` 류)
 * 둘 다 받는다. 모르는 모양이면 빈 객체.
 */
export function parseFisheyeLensView(response: unknown): FisheyeLensView {
  const out: FisheyeLensView = {};
  if (typeof response === 'string') {
    for (const line of response.split(/\r?\n/)) {
      const m = /(?:^|\.)(LensModel|CameraPosition)=(.*)$/.exec(line.trim());
      if (m) {
        if (m[1] === 'LensModel' && out.lensModel === undefined) out.lensModel = m[2].trim();
        if (m[1] === 'CameraPosition' && out.cameraPosition === undefined) out.cameraPosition = m[2].trim();
      }
    }
    return out;
  }
  if (typeof response === 'object' && response !== null) {
    const record = response as Record<string, any>;
    const entry = Array.isArray(record.FisheyeLens) ? record.FisheyeLens[0] : Array.isArray(record.Channel) ? record.Channel[0] : record;
    if (entry && typeof entry === 'object') {
      if (typeof entry.LensModel === 'string') out.lensModel = entry.LensModel;
      if (typeof entry.CameraPosition === 'string') out.cameraPosition = entry.CameraPosition;
    }
  }
  return out;
}

/** CameraPosition -> 설치 방향 (플레이어 fisheye.mount). 모르면 천장(어안 카메라의 일반적인 설치).
 *  실기(XNF-A8014R)에서 확인한 값은 'Ceiling' 뿐이다. 'Wall'/'Ground' 는 같은 이름 규칙을 가정한 매핑이며
 *  TODO: 해당 설정의 카메라로 실제 응답 값을 확인할 것. */
export function mountFromCameraPosition(position: unknown): FisheyeMount {
  const value = typeof position === 'string' ? position.trim().toLowerCase() : '';
  return value === 'wall' ? 'wall' : value === 'ground' ? 'ground' : 'ceiling';
}

export interface ImageCircle {
  /** 픽셀 좌표 (분석한 이미지 기준). */
  cx: number;
  cy: number;
  r: number;
  /** 맞춤 잔차 RMS (픽셀). */
  rms: number;
  /** 원 경계로 쓴 광선 수 / 전체 광선 수. */
  coverage: number;
}

/** 최소제곱 원 맞춤 (Kåsa). points 는 [x0,y0,x1,y1,...]. 3점 미만이면 null. */
export function fitCircle(points: ArrayLike<number>): { cx: number; cy: number; r: number; rms: number } | null {
  const n = Math.floor(points.length / 2);
  if (n < 3) return null;
  // 정규방정식: [Sxx Sxy Sx][a]   [Sx(x²+y²)]
  //             [Sxy Syy Sy][b] = [Sy(x²+y²)]
  //             [Sx  Sy  n ][c]   [S(x²+y²) ]   with x²+y² = 2ax + 2by + c
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (let i = 0; i < n; i++) {
    const x = points[2 * i], y = points[2 * i + 1], z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z;
  }
  const A = [
    [2 * sxx, 2 * sxy, sx],
    [2 * sxy, 2 * syy, sy],
    [2 * sx, 2 * sy, n],
  ];
  const B = [sxz, syz, sz];
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  if (Math.abs(D) < 1e-12) return null;
  const col = (k: number) => A.map((row, i) => row.map((v, j) => (j === k ? B[i] : v)));
  const a = det(col(0)) / D, b = det(col(1)) / D, c = det(col(2)) / D;
  const r = Math.sqrt(Math.max(0, c + a * a + b * b));
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(points[2 * i] - a, points[2 * i + 1] - b) - r;
    ss += d * d;
  }
  return { cx: a, cy: b, r, rms: Math.sqrt(ss / n) };
}

/**
 * RGBA 프레임에서 어안 영상 원을 찾는다. 프레임 중심에서 `rays` 개 방향으로 바깥쪽을 훑어
 * 마지막 밝은 픽셀(max(R,G,B) > darkThreshold)을 경계로 삼는다. 프레임 끝까지 밝으면(원이 잘림)
 * 그 광선은 버린다. 경계로 쓸 광선이 1/4 미만이면 null (원이 프레임을 덮거나 화면이 어두움).
 */
export function detectImageCircle(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  options: { rays?: number; darkThreshold?: number } = {}
): ImageCircle | null {
  const rays = options.rays ?? 180;
  const dark = options.darkThreshold ?? 24;
  const cx0 = (width - 1) / 2, cy0 = (height - 1) / 2;
  const maxR = Math.hypot(cx0, cy0);
  const pts: number[] = [];
  const bright = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) > dark;
  };
  for (let k = 0; k < rays; k++) {
    const t = (2 * Math.PI * k) / rays, dx = Math.cos(t), dy = Math.sin(t);
    let lastBright = -1;
    let hitEdge = false;
    for (let s = 0; s <= maxR; s += 0.5) {
      const x = Math.round(cx0 + dx * s), y = Math.round(cy0 + dy * s);
      if (x < 0 || y < 0 || x >= width || y >= height) { hitEdge = true; break; }
      if (bright(x, y)) lastBright = s;
    }
    // 원이 프레임 끝에서 잘린 방향: 마지막 밝은 점이 프레임 끝 바로 앞이면 경계가 아니다.
    if (lastBright < 0) continue;
    const ex = cx0 + dx * lastBright, ey = cy0 + dy * lastBright;
    const nearEdge = ex < 1.5 || ey < 1.5 || ex > width - 2.5 || ey > height - 2.5;
    if (hitEdge && nearEdge) continue;
    pts.push(ex, ey);
  }
  const used = pts.length / 2;
  if (used < rays / 4) return null;
  const fit = fitCircle(pts);
  if (!fit) return null;
  return { ...fit, coverage: used / rays };
}

export interface CircleCheck {
  ok: boolean;
  /** 패키지 메시 가정(정사각형 프레임 정중앙, 반지름 = 프레임 절반)과 어긋난 내용. */
  issues: string[];
}

/** 측정한 원을 패키지 메시의 가정과 비교한다. 허용 오차: 중심 2%, 반지름 5%. */
export function checkImageCircle(circle: ImageCircle | null, width: number, height: number): CircleCheck {
  const issues: string[] = [];
  if (width !== height) {
    issues.push(`frame is not square (${width}x${height})`);
  }
  if (circle === null) {
    issues.push('image circle not found (circle fills/exceeds the frame, or the scene is too dark)');
    return { ok: false, issues };
  }
  const half = Math.min(width, height) / 2;
  const offX = Math.abs(circle.cx - (width - 1) / 2) / width;
  const offY = Math.abs(circle.cy - (height - 1) / 2) / height;
  if (offX > 0.02 || offY > 0.02) {
    issues.push(`circle center off by ${(offX * 100).toFixed(1)}%/${(offY * 100).toFixed(1)}%`);
  }
  const rRatio = circle.r / half;
  if (Math.abs(rRatio - 1) > 0.05) {
    issues.push(`circle radius is ${(rRatio * 100).toFixed(0)}% of half the frame`);
  }
  return { ok: issues.length === 0, issues };
}

/** 화면 표시용 한 줄 요약. */
export function describeLens(model: string | undefined, lens: FisheyeLensProfile, mount: FisheyeMount): string {
  const name = model && model.trim() !== '' ? model.trim() : 'Unknown model';
  const law = `${lens.fov}° ${lens.projection}`;
  return lens.verified ? `${name} · ${law} · ${mount}` : `${name} · unverified lens, using default ${law} · ${mount}`;
}
