import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig(({ isPreview, mode }) => {
  const isStaging = isPreview || mode === "development" || mode === "preview" || mode === "staging";

  return {
    worker: defineWorker({
      name: isStaging ? "masidy-store-preview" : "masidy-store1",
      entrypoint: "worker.ts",
      compatibilityDate: "2026-11-25",
      compatibilityFlags: ["nodejs_compat"],
      workersDev: isStaging,
      previewUrls: isStaging,
      triggers: isStaging ? [] : [triggers.scheduled({ schedule: "0 3 * * *" })],
      observability: {
        enabled: true,
        logs: { enabled: true, invocationLogs: true },
        traces: { enabled: true },
      },
      assets: {
        htmlHandling: "none",
        notFoundHandling: "none",
        runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
      },
      env: {
        DB: bindings.d1(
          isStaging
            ? {
                id: "d9851218-a17e-4ec1-ad85-d3d725447513",
                name: "masidy-staging-db",
              }
            : {
                id: "f05b7c92-b9c5-4beb-ba0a-c4f5e798cb34",
                name: "masidy-store-production",
                jurisdiction: "eu",
              },
        ),
        ASSETS: bindings.assets(),
        IMAGES: bindings.images(),
        VINEXT_KV_CACHE: bindings.kv({
          id: "9a4a24c8eb7144c88cdc89c7ef8c8924",
        }),
        NEXT_PUBLIC_SITE_URL: bindings.text("https://www.masidy.store/"),
        NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: bindings.text(
          "pk_live_51Tbx6eD31DwzbfMdU3XmOPRAI30Nvz0quy10NHSvZC1bAsFwwhOwmT5OkeP8rEqjPAfUarGJLVpzwyc4E0Md94Id00fojt4kTZ",
        ),
        PUBLIC_SITE_URL: bindings.text(
          isStaging ? "http://localhost:3001" : "https://www.masidy.store",
        ),
        USE_PAYMENT_LINKS: bindings.text(String(false)),
        MARKETPLACE_CHECKOUT_ENABLED: bindings.text("false"),
        PRINTIFY_API_TOKEN: bindings.secret(),
        PRINTIFY_SHOP_ID: bindings.text("29995499"),
        PRINTFUL_API_TOKEN: bindings.secret(),
        PRINTFUL_STORE_ID: bindings.text("19117823"),
        STRIPE_SECRET_KEY: bindings.secret(),
        STRIPE_WEBHOOK_SECRET: bindings.secret(),
        RESEND_API_KEY: bindings.secret(),
        ADMIN_SETUP_TOKEN: bindings.secret(),
      },
    }),
  };
});
