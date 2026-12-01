/** 말하기 답변 녹음 1개의 최대 크기. Nginx 업로드 한도(10MB)와 같다. */
export const AUDIO_MAX_BYTES = 10 * 1024 * 1024;
/** 녹음 길이에 따라 변환 시간이 늘어나 LLM 호출보다 길게 둔다. */
export const TRANSCRIBE_TIMEOUT_MS = 30_000;

// MP4 계열 중 오디오 녹음에 쓰는 브랜드. HEIC(heic·mif1 등)와 겹치지 않는다.
const MP4_AUDIO_BRANDS = new Set([
  'M4A ',
  'M4B ',
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'dash',
  'avc1',
]);

/** OpenAI는 파일 이름의 확장자로 형식을 판단하므로 형식별 확장자를 붙인다. */
export const AUDIO_EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
};

/**
 * 확장자나 요청 헤더가 아니라 파일 앞부분으로 녹음 형식을 판단한다.
 * 허용하지 않는 형식이면 null.
 */
export function sniffAudioType(data: Buffer): string | null {
  const ascii = (start: number, end: number) =>
    data.subarray(start, end).toString('latin1');
  // WebM·Matroska: EBML 헤더 (Chrome·Android MediaRecorder 기본)
  if (
    data.length >= 4 &&
    data[0] === 0x1a &&
    data[1] === 0x45 &&
    data[2] === 0xdf &&
    data[3] === 0xa3
  )
    return 'audio/webm';
  // MP4·M4A: ftyp 상자의 주 브랜드 (Safari·iOS MediaRecorder 기본)
  if (
    data.length >= 12 &&
    ascii(4, 8) === 'ftyp' &&
    MP4_AUDIO_BRANDS.has(ascii(8, 12))
  )
    return 'audio/mp4';
  if (data.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE')
    return 'audio/wav';
  if (data.length >= 4 && ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (data.length >= 3 && ascii(0, 3) === 'ID3') return 'audio/mpeg';
  // ID3 태그 없는 MP3: 프레임 동기 11비트(0xFFE)와 0이 아닌 레이어.
  // 레이어가 0인 FF F1/F9는 AAC(ADTS)라 받지 않고, JPEG(FF D8)는 동기 비트가 맞지 않는다.
  if (
    data.length >= 2 &&
    data[0] === 0xff &&
    (data[1] & 0xe0) === 0xe0 &&
    (data[1] & 0x06) !== 0
  )
    return 'audio/mpeg';
  return null;
}
