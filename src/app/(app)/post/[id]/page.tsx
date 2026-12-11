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
      title: "Post unavailable",
      description: "This post is not available on Affiliate Chat Box.",
      robots: { index: false, follow: false },
    };
  }
  const description = String(post.postContent || "View this post on Affiliate Chat Box.").slice(0, 200);
  const url = `${getSiteUrl()}/post/${encodeURIComponent(id)}`;
  const image = `${url}/opengraph-image`;

  return {
    title: LINKEDIN_POST_TITLE,
    description,
    openGraph: {
      title: LINKEDIN_POST_TITLE,
      description,
      url,
      siteName: "Affiliate Chat Box",
      type: "article",
      images: [{ url: image, width: 1200, height: 630, alt: LINKEDIN_POST_TITLE }],
    },
    twitter: {
      card: "summary_large_image",
      title: LINKEDIN_POST_TITLE,
      description,
      images: [image],
    },
  };
}

export { default } from "./post-page-client";
