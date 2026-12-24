/** Address of a product photo, in Supabase or in the local development folder. */
export function imageUrl(path: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return base ? `${base}/storage/v1/object/public/products/${path}` : `/local-images/${path}`;
}
