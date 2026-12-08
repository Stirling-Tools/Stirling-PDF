package stirling.software.common.web;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;

import stirling.software.common.io.Resource;

/** A byte range of another resource, served as a 206 partial response. */
record ResourceRegion(Resource resource, long start, long length) implements Resource {

    @Override
    public InputStream getInputStream() throws IOException {
        InputStream in = resource.getInputStream();
        in.skipNBytes(start);
        return in;
    }

    @Override
    public boolean exists() {
        return resource.exists();
    }

    @Override
    public String getFilename() {
        return resource.getFilename();
    }

    @Override
    public String getDescription() {
        return resource.getDescription();
    }

    @Override
    public long contentLength() {
        return length;
    }

    @Override
    public File getFile() throws IOException {
        return resource.getFile();
    }

    @Override
    public URL getURL() throws IOException {
        return resource.getURL();
    }
}
