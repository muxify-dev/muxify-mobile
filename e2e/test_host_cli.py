"""Tests of e2e/host_cli.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import platform
import subprocess
import tempfile
import unittest

import host_cli


class HostCliTest(unittest.TestCase):
    def setUp(self):
        self.repo = pathlib.Path(tempfile.mkdtemp())/'muxify'
        self.repo.mkdir()
        self.git('init', '-q')
        self.old, self.pinned, self.new = (self.commit(name) for name in ('old', 'pinned', 'new'))
        self.folder = self.repo/'build/host-cli'
        self.folder.mkdir(parents=True)
        self.binary = self.folder/host_cli.binary_name()

    def git(self, *args):
        return subprocess.run(['git', '-C', str(self.repo), '-c', 'user.name=t', '-c', 'user.email=t@t', *args],
                              check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, name):
        self.git('commit', '-q', '--allow-empty', '-m', name)
        return self.git('rev-parse', 'HEAD')

    def stamp(self, line):
        """Writes the version file and a binary of this machine that carries the stamp, as make host-cli does. On
        Linux, the binary of this machine is one of the Linux binaries whose stamp the check reads."""
        (self.folder/'version').write_text(line + '\n')
        self.binary.write_bytes(f'x{line.removeprefix("muxify ")}'.encode() + b'\0y')

    def build(self, commit, printed=None):
        line = f'muxify {commit[:8]} 1796000000'
        self.stamp(line)
        return host_cli.problem(self.folder, self.pinned, lambda _: printed or line)

    def test_a_build_of_the_pinned_commit_or_a_newer_one_passes(self):
        self.assertIsNone(self.build(self.pinned))
        self.assertIsNone(self.build(self.new))

    def test_a_build_older_than_the_pinned_commit_fails_with_the_build_command(self):
        found = self.build(self.old)
        self.assertIn(f'older than the desktop commit {self.pinned[:8]}', found)
        self.assertIn('make host-cli', found)

    def test_a_build_older_than_the_published_one_fails(self):
        line = f'muxify {self.new[:8]} 1796000000'
        self.stamp(line)
        check = lambda published: host_cli.problem(self.folder, self.pinned, lambda _: line, lambda: published)
        self.assertIn('older than', check('muxify abcdef12 1796000001'))
        self.assertIn('make host-cli', check('muxify abcdef12 1796000001'))
        self.assertIsNone(check('muxify abcdef12 1796000000'))
        self.assertIsNone(check('muxify abcdef12 1795999999'))
        self.assertIsNone(check(None))
        self.assertIsNone(check('Not Found'))

    def test_a_binary_of_another_build_than_the_version_file_fails(self):
        self.assertIn('build it again', self.build(self.new, printed=f'muxify {self.old[:8]} 1795000000'))

    def test_linux_binaries_of_another_build_fail(self):
        # A Linux binary that is not the one of this machine, which build() writes.
        other = next(name for name in ('muxify-linux-aarch64', 'muxify-linux-x86_64') if name != self.binary.name)
        (self.folder/other).write_bytes(f'x{self.new[:8]} 1796000000'.encode() + b'\0y')
        self.assertIsNone(self.build(self.new))
        (self.folder/other).write_bytes(f'x{self.old[:8]} 1795000000'.encode() + b'\0y')
        self.assertIn(f'{other} is not a build of', self.build(self.new))

    def test_a_plain_swift_build_fails(self):
        self.stamp('muxify dev 0')
        found = host_cli.problem(self.folder, self.pinned, lambda _: 'muxify dev 0')
        self.assertIn('not a make host-cli build', found)

    def test_a_repository_without_the_pinned_commit_fails(self):
        self.stamp(f'muxify {self.new[:8]} 1796000000')
        found = host_cli.problem(self.folder, 'f' * 40, lambda _: f'muxify {self.new[:8]} 1796000000')
        self.assertIn('does not have the commit ffffffff', found)

    def test_no_binary_fails(self):
        self.stamp(f'muxify {self.new[:8]} 1796000000')
        self.binary.unlink()
        self.assertIn(f'no Host CLI at {self.binary}', host_cli.problem(self.folder, self.pinned, lambda _: None))

    def test_the_binary_is_the_one_of_this_machine(self):
        system, machine = platform.system().lower(), platform.machine()
        self.assertEqual(host_cli.binary_name(), f'muxify-{system}-{machine}')
        self.assertIn(host_cli.binary_name(), {'muxify-darwin-arm64', 'muxify-linux-x86_64', 'muxify-linux-aarch64'})


if __name__ == '__main__':
    unittest.main()
