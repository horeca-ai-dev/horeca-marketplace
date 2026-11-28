-- D6-B4 — one position per image of a product, checked at the END of a transaction when a statement asks for it.
--
-- Why: a product has at most eight images, positions 0..7 (CHECK product_images_position). Reordering them means
-- giving every image a new position in one go. With a plain unique index PostgreSQL checks each row the moment it is
-- written, so a swap of two positions — or any permutation of eight images, where no position is free to park one in —
-- fails halfway through. A DEFERRABLE constraint can be told (SET CONSTRAINTS … DEFERRED, in the reorder service only)
-- to check at the end of the transaction instead.
--
-- INITIALLY IMMEDIATE keeps everything else exactly as it was: an upload that takes a position somebody else just took
-- still fails at once with the same constraint name (`product_images_product_position_uq`), which addProductImage
-- turns into its 409.
--
-- Not an ERD change: the same columns, the same rule. The Drizzle schema keeps `uniqueIndex(...)` on purpose — a
-- unique constraint is not something Drizzle can declare as deferrable, and changing the declaration would make the
-- next `drizzle-kit generate` want to undo this migration. tests/integration/product-images.test.ts checks in the real
-- database that the object is a deferrable constraint.
DROP INDEX "product_images_product_position_uq";--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_position_uq" UNIQUE ("product_id", "position") DEFERRABLE INITIALLY IMMEDIATE;
