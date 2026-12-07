/**
 * Profile photo: chosen from the gallery, cropped square in the system picker, shrunk to 512 px and kept as an app-private
 * file (documentDirectory/profile/). Only its path is stored, in app_metadata. Stays on this device: never uploaded or synced.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import type { IDatabase } from '../db/types.ts';

export const PROFILE_PHOTO_KEY = 'profile_photo_path';
const DIR = `${FileSystem.documentDirectory ?? ''}profile/`;
const SIZE = 512;

async function storedPath(db: IDatabase): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM app_metadata WHERE key = ?', PROFILE_PHOTO_KEY);
  return row?.value || null;
}

async function setPath(db: IDatabase, path: string | null): Promise<void> {
  if (path === null) { await db.runAsync('DELETE FROM app_metadata WHERE key = ?', PROFILE_PHOTO_KEY); return; }
  await db.runAsync(
    `INSERT INTO app_metadata (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    PROFILE_PHOTO_KEY, path, new Date().toISOString(),
  );
}

/** The saved photo's file URI, or null (none chosen, or the file is gone). */
export async function getProfilePhoto(db: IDatabase): Promise<string | null> {
  const path = await storedPath(db);
  if (!path) return null;
  const info = await FileSystem.getInfoAsync(path).catch(() => ({ exists: false }));
  return info.exists ? path : null;
}

/**
 * Opens the gallery with the system crop step (square). Returns the new photo's URI, null when the person cancelled,
 * or throws a readable error (permission refused, unreadable image).
 */
export async function pickProfilePhoto(db: IDatabase): Promise<string | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error('Allow photo access in Settings to choose a profile photo.');
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1, exif: false });
  if (res.canceled || !res.assets?.[0]?.uri) return null;
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const ref = await ImageManipulator.manipulate(res.assets[0].uri).resize({ width: SIZE }).renderAsync();
  const shrunk = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
  await FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => undefined);
  // A new name each time, so the image is never served from the old file's cache.
  const dest = `${DIR}avatar-${Date.now()}.jpg`;
  await FileSystem.copyAsync({ from: shrunk.uri, to: dest });
  await FileSystem.deleteAsync(shrunk.uri, { idempotent: true }).catch(() => undefined);
  const before = await storedPath(db);
  await setPath(db, dest);
  if (before && before !== dest) await FileSystem.deleteAsync(before, { idempotent: true }).catch(() => undefined);
  return dest;
}

export async function removeProfilePhoto(db: IDatabase): Promise<void> {
  const before = await storedPath(db);
  await setPath(db, null);
  if (before) await FileSystem.deleteAsync(before, { idempotent: true }).catch(() => undefined);
}
