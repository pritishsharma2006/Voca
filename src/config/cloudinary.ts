import "dotenv/config";
import { v2 as cloudinary } from "cloudinary";

let configured = false;

export function getCloudinary(): typeof cloudinary {
    if (configured) {
        return cloudinary;
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

    if (!cloudName || !apiKey || !apiSecret) {
        throw new Error(
            "Missing Cloudinary configuration for legacy storage operation."
        );
    }

    cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
        secure: true,
    });

    configured = true;

    return cloudinary;
}
