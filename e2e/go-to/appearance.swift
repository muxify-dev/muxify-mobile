let before = try Screen("before")
let reading = try Screen("reading")
let after = try Screen("after")
let row = before.frame("Topic One")
guard row == reading.frame("Topic One"), row == after.frame("Topic One") else {
    fail("Topic One moved while the Host read Go to")
}
let words = reading.frame("Reading Go to…")
guard words.maxY <= row.minY + 1, words.minX >= reading.frame("Go to on Dev Host").maxX else {
    fail("the read overlaps the Host name or the first row")
}
guard reading.matching(words, { r, g, b in r > 185 && g > 80 && g < 210 && b < 90 }).count > 10 else {
    fail("the read status is not amber")
}
print("PASS: the Go to header showed the read in amber and Topic One stayed at the same place")
