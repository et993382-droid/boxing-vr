/**
 * 영수증 사진 선택/촬영 래퍼 (expo-image-picker) — UI 에서 분리한 얇은 어댑터.
 *
 * - 카메라 촬영 / 앨범 선택만 지원하고, 결과는 base64 문자열로 메모리에서만 돌려준다.
 * - 사진은 어디에도 저장하지 않으며 서버로 한 번 전송한 뒤 버린다.
 * - quality 0.5 로 압축해 업로드(HTTP API → Lambda 6MB 본문 한도 안 · 서버 상한 4MB).
 */

import * as ImagePicker from 'expo-image-picker';
import { t } from '../i18n';

export interface ReceiptImagePayload {
  imageBase64: string;
  mimeType: string;
}

export type ReceiptPickResult =
  | { status: 'picked'; image: ReceiptImagePayload }
  | { status: 'cancelled' }
  | { status: 'permission_denied' }
  | { status: 'failed'; message: string };

const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: false,
  quality: 0.5,
  base64: true,
  exif: false,
};

export async function pickReceiptImage(source: 'camera' | 'library'): Promise<ReceiptPickResult> {
  try {
    if (source === 'camera') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return { status: 'permission_denied' };
    } else {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) return { status: 'permission_denied' };
    }

    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
        : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
    if (result.canceled) return { status: 'cancelled' };

    const asset = result.assets?.[0];
    const base64 = asset?.base64;
    if (!base64) return { status: 'failed', message: t('entitlement.pick.empty') };

    // expo-image-picker 의 base64 는 JPEG 로 인코딩된다 — 서버는 매직바이트로 형식을 다시 판별한다
    const mimeType = typeof asset.mimeType === 'string' && asset.mimeType ? asset.mimeType : 'image/jpeg';
    return { status: 'picked', image: { imageBase64: base64, mimeType } };
  } catch (err) {
    console.warn('[receiptPicker] pick failed', err instanceof Error ? err.name : 'Error');
    return { status: 'failed', message: t('entitlement.pick.readFailed') };
  }
}
