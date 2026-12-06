import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { STUDENTS_BY_CLASS } from '../data/students.ts';
import type { ClassCode, StudentRecord } from '../types/grading.ts';
import { formatPdfScoreCell } from './scoring.ts';

export function downloadClassGradesPdf(
  classCode: ClassCode,
  studentsMap: Record<string, StudentRecord>
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const roster = STUDENTS_BY_CLASS[classCode];
  const printDate = new Date().toLocaleDateString('id-ID', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const rows = roster.map((student) => {
    const rec = studentsMap[student.id];
    const q1 = rec ? formatPdfScoreCell(rec.questions[1]?.score) : '-';
    const q2 = rec ? formatPdfScoreCell(rec.questions[2]?.score) : '-';
    const q3 = rec ? formatPdfScoreCell(rec.questions[3]?.score) : '-';
    const q4 = rec ? formatPdfScoreCell(rec.questions[4]?.score) : '-';
    const q5 = rec ? formatPdfScoreCell(rec.questions[5]?.score) : '-';
    const total = rec ? formatPdfScoreCell(rec.totalPoints) : '-';
    const nilai100 = rec ? formatPdfScoreCell(rec.grade100) : '-';

    return [
      String(student.no),
      student.name,
      student.classCode,
      q1,
      q2,
      q3,
      q4,
      q5,
      total,
      nilai100,
    ];
  });

  // Header block on Page 1
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 39, 77); // Navy
  doc.text('DAFTAR NILAI ESAI FISIKA KELAS X', 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(51, 65, 85);
  doc.text(`Kelas: ${classCode}   |   Jumlah Murid: ${roster.length}   |   Tanggal Cetak: ${printDate}`, 14, 22);

  autoTable(doc, {
    startY: 27,
    head: [
      [
        'NO',
        'NAMA MURID',
        'KELAS',
        'ESAI 1',
        'ESAI 2',
        'ESAI 3',
        'ESAI 4',
        'ESAI 5',
        'TOTAL /40',
        'NILAI /100',
      ],
    ],
    body: rows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 2.4,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 39, 77], // Navy header
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 12 },
      1: { halign: 'left', cellWidth: 74 },
      2: { halign: 'center', cellWidth: 18 },
      3: { halign: 'center', cellWidth: 20 },
      4: { halign: 'center', cellWidth: 20 },
      5: { halign: 'center', cellWidth: 20 },
      6: { halign: 'center', cellWidth: 20 },
      7: { halign: 'center', cellWidth: 20 },
      8: { halign: 'center', cellWidth: 26, fontStyle: 'bold' },
      9: { halign: 'center', cellWidth: 26, fontStyle: 'bold' },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { top: 27, left: 14, right: 14, bottom: 20 },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(
        'Keterangan: Skor maks tiap soal = 8 poin (Total maks = 40). Konversi Nilai = (Total Poin ÷ 40) × 100. Tanda "-" menandakan belum dinilai.',
        14,
        pageHeight - 10
      );
      doc.text(
        `Halaman ${data.pageNumber} dari ${pageCount}`,
        pageWidth - 14,
        pageHeight - 10,
        { align: 'right' }
      );
    },
  });

  doc.save(`DAFTAR_NILAI_ESAI_FISIKA_${classCode}.pdf`);
}
