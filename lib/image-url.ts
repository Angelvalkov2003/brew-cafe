/** Address of a product photo, in Cloudinary or in the local development folder. */
export function imageUrl(path: string) {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD;
  return cloud ? `https://res.cloudinary.com/${cloud}/image/upload/brew/${path}` : `/local-images/${path}`;
}
