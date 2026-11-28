/** Where the product table leads (the form itself is D6-A2). */
export const NEW_PRODUCT_HREF = "/supplier/products/new";

export const editProductHref = (productId: string) =>
  `/supplier/products/${encodeURIComponent(productId)}/edit`;
