/** Where the product table leads (the form itself is D6-A2). */
export const NEW_PRODUCT_HREF = "/dobavljac/proizvodi/novi";

/**
 * The search parameter that carries the category chosen in the product form: the form (a Client
 * Component) writes it, the form pages (Server Components) read it. It lives HERE, in a module without
 * "use client" — a server page that imports a constant from a client file gets a client reference
 * instead of the string (client-boundary.test.ts).
 */
export const CATEGORY_PARAM = "category";

export const editProductHref = (productId: string) =>
  `/dobavljac/proizvodi/${encodeURIComponent(productId)}/izmjena`;

/** The price editor of a product: volume tiers and buyer prices (stretch S1, S1-A1). */
export const productPricesHref = (productId: string) =>
  `/dobavljac/proizvodi/${encodeURIComponent(productId)}/cijene`;
