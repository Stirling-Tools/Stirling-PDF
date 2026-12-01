package stirling.software.proprietary.workflow.dto;

import org.springframework.web.multipart.MultipartFile;

import lombok.Data;

/** A participant's stamp: the cert-sign endpoint's appearance fields, named the same way. */
@Data
public class StampAppearanceRequest {

    private String stampGraphic;
    private MultipartFile signatureImage;
    private String name;
    private String fieldName;
    private Integer pageNumber;
    private Float x;
    private Float y;
    private Float width;
    private Float height;
    private String timeZone;
    private String signedByLabel;
    private String dateLabel;
    private String reasonLabel;
    private String locationLabel;
}
