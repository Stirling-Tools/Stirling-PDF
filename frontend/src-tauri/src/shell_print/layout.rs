//! Where a PDF page lands on the paper: turned to match the paper's orientation,
//! shrunk to the printable area when it does not fit (never enlarged), and centred.

/// The part of the paper the printer can reach, in points (1/72 inch).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PrintableArea {
    pub width: f32,
    pub height: f32,
}

/// The page's box, in points from the printable area's top-left corner.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
    /// Turned a quarter-turn anticlockwise, so the page's top edge runs up the left side.
    pub rotated: bool,
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
}

pub fn place(page_width: f32, page_height: f32, area: &PrintableArea) -> Option<Placement> {
    if !(page_width > 0.0 && page_height > 0.0) {
        return None;
    }
    let rotated =
        page_width != page_height && (page_width > page_height) != (area.width > area.height);
    let (width, height) = if rotated {
        (page_height, page_width)
    } else {
        (page_width, page_height)
    };
    let scale = (area.width / width).min(area.height / height).min(1.0);
    let (width, height) = (width * scale, height * scale);
    Some(Placement {
        rotated,
        left: (area.width - width) / 2.0,
        top: (area.height - height) / 2.0,
        width,
        height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // US Letter with a quarter-inch unprintable margin all round.
    const LETTER: PrintableArea = PrintableArea {
        width: 576.0,
        height: 756.0,
    };

    fn fits(placement: &Placement, area: &PrintableArea) -> bool {
        let edge = 0.01;
        placement.left >= -edge
            && placement.top >= -edge
            && placement.left + placement.width <= area.width + edge
            && placement.top + placement.height <= area.height + edge
    }

    #[test]
    fn small_page_prints_at_actual_size_centred() {
        // A6 portrait.
        let placement = place(298.0, 420.0, &LETTER).unwrap();
        assert_eq!(
            placement,
            Placement {
                rotated: false,
                left: (576.0 - 298.0) / 2.0,
                top: (756.0 - 420.0) / 2.0,
                width: 298.0,
                height: 420.0,
            }
        );
    }

    #[test]
    fn full_size_page_shrinks_into_the_printable_area() {
        let placement = place(612.0, 792.0, &LETTER).unwrap();
        assert!(!placement.rotated);
        assert!(fits(&placement, &LETTER));
        assert!((placement.width / placement.height - 612.0 / 792.0).abs() < 1e-4);
        // Width is the tighter fit, so it fills the area edge to edge.
        assert!((placement.width - 576.0).abs() < 0.01);
    }

    #[test]
    fn landscape_page_turns_to_fit_portrait_paper() {
        let placement = place(792.0, 612.0, &LETTER).unwrap();
        assert!(placement.rotated);
        assert!(fits(&placement, &LETTER));
        // The box is portrait: the page's height now runs across the paper.
        assert!((placement.width / placement.height - 612.0 / 792.0).abs() < 1e-4);
    }

    #[test]
    fn landscape_page_stays_upright_on_landscape_paper() {
        let landscape = PrintableArea {
            width: 756.0,
            height: 576.0,
        };
        assert!(!place(792.0, 612.0, &landscape).unwrap().rotated);
        assert!(place(612.0, 792.0, &landscape).unwrap().rotated);
    }

    #[test]
    fn square_page_is_never_turned() {
        assert!(!place(500.0, 500.0, &LETTER).unwrap().rotated);
    }

    #[test]
    fn page_without_size_has_no_placement() {
        assert_eq!(place(0.0, 792.0, &LETTER), None);
        assert_eq!(place(612.0, f32::NAN, &LETTER), None);
    }
}
