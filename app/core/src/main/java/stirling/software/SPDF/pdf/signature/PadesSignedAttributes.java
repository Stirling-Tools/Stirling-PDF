package stirling.software.SPDF.pdf.signature;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.util.Hashtable;
import java.util.Map;

import org.bouncycastle.asn1.ASN1EncodableVector;
import org.bouncycastle.asn1.DERSet;
import org.bouncycastle.asn1.cms.Attribute;
import org.bouncycastle.asn1.cms.AttributeTable;
import org.bouncycastle.asn1.cms.CMSAttributes;
import org.bouncycastle.asn1.ess.ESSCertIDv2;
import org.bouncycastle.asn1.ess.SigningCertificateV2;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.GeneralName;
import org.bouncycastle.asn1.x509.GeneralNames;
import org.bouncycastle.asn1.x509.IssuerSerial;
import org.bouncycastle.cms.DefaultSignedAttributeTableGenerator;

/**
 * Signed attributes for a PAdES baseline signature (ETSI EN 319 142-1): the signing certificate is
 * bound with signing-certificate-v2, and the CMS signing-time attribute is left out because PAdES
 * carries the claimed signing time in the signature dictionary's /M entry instead.
 */
final class PadesSignedAttributes extends DefaultSignedAttributeTableGenerator {

    PadesSignedAttributes(X509Certificate signingCertificate)
            throws CertificateEncodingException, NoSuchAlgorithmException {
        super(new AttributeTable(signingCertificateV2(signingCertificate)));
    }

    @Override
    @SuppressWarnings({"rawtypes", "unchecked"})
    protected Hashtable createStandardAttributeTable(Map parameters) {
        Hashtable table = super.createStandardAttributeTable(parameters);
        table.remove(CMSAttributes.signingTime);
        return table;
    }

    private static ASN1EncodableVector signingCertificateV2(X509Certificate cert)
            throws CertificateEncodingException, NoSuchAlgorithmException {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
        IssuerSerial issuerSerial =
                new IssuerSerial(
                        new GeneralNames(
                                new GeneralName(
                                        X500Name.getInstance(
                                                cert.getIssuerX500Principal().getEncoded()))),
                        cert.getSerialNumber());
        ESSCertIDv2 certId = new ESSCertIDv2(hash, issuerSerial);
        Attribute attribute =
                new Attribute(
                        PKCSObjectIdentifiers.id_aa_signingCertificateV2,
                        new DERSet(new SigningCertificateV2(new ESSCertIDv2[] {certId})));
        ASN1EncodableVector vector = new ASN1EncodableVector();
        vector.add(attribute);
        return vector;
    }
}
