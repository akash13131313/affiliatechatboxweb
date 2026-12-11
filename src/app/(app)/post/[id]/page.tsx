import { LINKEDIN_POST_TITLE } from "@/lib/linkedin-post-template";
import { fetchPublicPostMeta } from "@/lib/post-public-meta";
import { getSiteUrl } from "@/lib/site-url";
import type { Metadata } from "next";

type PageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  // Null for a malformed id and for any post that is not approved.
  const post = await fetchPublicPostMeta(id);
  if (!post) {
    return {
      metadataBase: new URL(getSiteUrl()),
      title: "Post unavailable",
      description: "This post is not available on Affiliate Chat Box.",
      robots: { index: false, follow: false },
    };
  }
  const description = String(post.postContent || "View this post on Affiliate Chat Box.").slice(0, 200);
  const siteUrl = getSiteUrl();
  const url = `${siteUrl}/post/${encodeURIComponent(id)}`;

  // No explicit `images` here: Next adds og:image / twitter:image itself from the
  // colocated opengraph-image.tsx. Inside the `(app)` route group that route is
  // served under a hashed name (/post/<id>/opengraph-image-<hash>), so the previous
  // hand-built `${url}/opengraph-image` pointed at a URL that returns 404.
  // `metadataBase` makes the generated image URL absolute on the public origin.
  return {
    metadataBase: new URL(siteUrl),
    title: LINKEDIN_POST_TITLE,
    description,
    openGraph: {
      title: LINKEDIN_POST_TITLE,
      description,
      url,
      siteName: "Affiliate Chat Box",
      type: "article",
    },
    twitter: {
      card: "summary_large_image",
      title: LINKEDIN_POST_TITLE,
      description,
    },
  };
}

export { default } from "./post-page-client";
