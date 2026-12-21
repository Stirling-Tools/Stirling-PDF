#!/bin/sh

# Set default backend URL if not provided
VITE_API_BASE_URL=${VITE_API_BASE_URL:-"http://backend:8080"}
# Strip trailing slashes so proxy paths do not become //api or //fonts.
while [ "$VITE_API_BASE_URL" != "${VITE_API_BASE_URL%/}" ]; do
    VITE_API_BASE_URL=${VITE_API_BASE_URL%/}
done

# Replace the placeholder in nginx.conf with the actual backend URL
sed -i "s|\${VITE_API_BASE_URL}|${VITE_API_BASE_URL}|g" /etc/nginx/nginx.conf

# Start nginx
exec nginx -g "daemon off;"
