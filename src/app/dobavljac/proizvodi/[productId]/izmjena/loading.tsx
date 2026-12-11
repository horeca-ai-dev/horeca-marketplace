/** Without this the parent's loading.tsx (the products TABLE skeleton) would show while the form loads. */
import { ProductFormSkeleton } from "@/app/dobavljac/proizvodi/form-skeleton";

export default function Loading() {
  return <ProductFormSkeleton status />;
}
